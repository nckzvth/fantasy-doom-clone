import * as THREE from 'three';
import { InputController } from './input';
import {
  ENEMIES,
  SEAL_COUNT,
  START_POSITION,
  START_YAW,
  TILE_SIZE,
  WORLD_MAP,
  carveDoorNear,
  isBlocked,
  isSolidTile,
  tileAtWorld,
  type EnemyKind
} from './world';

interface EnemyState {
  id: string;
  kind: EnemyKind;
  sprite: THREE.Sprite;
  position: THREE.Vector3;
  health: number;
  maxHealth: number;
  speed: number;
  damage: number;
  attackCooldown: number;
  alive: boolean;
}

interface SlashProjectile {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  maxLife: number;
  damage: number;
}

interface UiRefs {
  root: HTMLDivElement;
  overlay: HTMLDivElement;
  health: HTMLSpanElement;
  mana: HTMLSpanElement;
  seals: HTMLSpanElement;
  status: HTMLSpanElement;
  weapon: HTMLImageElement;
  minimap: HTMLCanvasElement;
}

const ASSET = {
  weapon: `${import.meta.env.BASE_URL}assets/game/sprites/longsword_upright.png`,
  enemies: {
    imp: `${import.meta.env.BASE_URL}assets/game/sprites/imp.png`,
    zombie: `${import.meta.env.BASE_URL}assets/game/sprites/zombie.png`,
    skeleton: `${import.meta.env.BASE_URL}assets/game/sprites/skeleton.png`,
    death_speaker: `${import.meta.env.BASE_URL}assets/game/sprites/death_speaker.png`
  }
} as const;

const PLAYER_HEIGHT = 1.75;
const PLAYER_RADIUS = 0.52;
const ATTACK_DAMAGE = 38;
const SLASH_SPEED = 18;
const SLASH_LIFETIME = 0.72;
const SLASH_HIT_RADIUS = 1.15;
const MOUSE_SENSITIVITY = 0.0024;
const PITCH_LIMIT = 1.05;
const MAX_DELTA = 0.05;

export class FantasyDoomGame {
  private readonly container: HTMLDivElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(72, 1, 0.08, 82);
  private readonly input: InputController;
  private readonly ui: UiRefs;
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly enemies: EnemyState[] = [];
  private readonly projectiles: SlashProjectile[] = [];
  private readonly flashLight = new THREE.PointLight(0xff9a45, 0, 14, 2.2);
  private readonly slashTexture = this.createSlashTexture();
  private readonly playerPosition = new THREE.Vector3(START_POSITION.x, PLAYER_HEIGHT, START_POSITION.z);

  private yaw = START_YAW;
  private pitch = 0;
  private health = 100;
  private mana = 8;
  private lastAttackAt = -Infinity;
  private lastFrameAt = 0;
  private running = false;
  private rafId = 0;
  private sealsBroken = 0;
  private messageTimer = 0;
  private active = false;

  constructor(private readonly mount: HTMLElement) {
    this.container = document.createElement('div');
    this.container.className = 'game-shell';
    this.mount.appendChild(this.container);

    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x090608, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.className = 'game-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.ui = this.createUi();
    this.input = new InputController(this.container);

    this.container.addEventListener('click', () => {
      if (!this.active) {
        this.activate();
      }

      if (document.pointerLockElement !== this.container && this.canUsePointerLock()) {
        this.requestPointerLock();
      }
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.container;

      if (locked) {
        this.activate();
      }

      this.ui.overlay.classList.toggle('hidden', this.active);
    });

    window.addEventListener('resize', this.resize);
    this.resize();
    this.setupScene();
    this.installDebugHooks();
  }

  start(): void {
    if (this.running) {
      return;
    }

    this.running = true;
    this.lastFrameAt = performance.now();
    this.loop();
  }

  destroy(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.resize);
    this.input.destroy();
    this.renderer.dispose();
    this.mount.replaceChildren();
  }

  private setupScene(): void {
    if (isSolidTile(tileAtWorld(START_POSITION.x, START_POSITION.z))) {
      throw new Error('START_POSITION is inside a solid tile.');
    }

    this.scene.fog = new THREE.FogExp2(0x100b0c, 0.045);

    const ambient = new THREE.HemisphereLight(0xffc985, 0x1d1622, 1.35);
    this.scene.add(ambient);

    const torch = new THREE.PointLight(0xff8a36, 24, 26, 1.6);
    torch.position.set(this.playerPosition.x, 2.4, this.playerPosition.z);
    this.scene.add(torch);
    this.scene.add(this.flashLight);

    const wallTexture = this.createDungeonTexture('wall');
    const rockTexture = this.createDungeonTexture('rock');
    const doorTexture = this.createDungeonTexture('door');
    const floorTexture = this.createDungeonTexture('floor');
    const ceilingTexture = this.createDungeonTexture('ceiling');

    const wallMaterial = new THREE.MeshLambertMaterial({ map: wallTexture });
    const rockMaterial = new THREE.MeshLambertMaterial({ map: rockTexture });
    const doorMaterial = new THREE.MeshLambertMaterial({ map: doorTexture });
    const wallGeometry = new THREE.BoxGeometry(TILE_SIZE, TILE_SIZE, TILE_SIZE);

    WORLD_MAP.forEach((row, rowIndex) => {
      row.forEach((tile, colIndex) => {
        if (!isSolidTile(tile)) {
          return;
        }

        const material = tile === 2 ? doorMaterial : tile === 3 ? rockMaterial : wallMaterial;
        const wall = new THREE.Mesh(wallGeometry, material);
        wall.position.set((colIndex + 0.5) * TILE_SIZE, TILE_SIZE / 2, (rowIndex + 0.5) * TILE_SIZE);
        wall.userData.tile = { row: rowIndex, col: colIndex };
        this.scene.add(wall);
      });
    });

    const width = WORLD_MAP[0].length * TILE_SIZE;
    const depth = WORLD_MAP.length * TILE_SIZE;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshLambertMaterial({ map: floorTexture, side: THREE.DoubleSide })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(width / 2, 0, depth / 2);
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(width, depth),
      new THREE.MeshLambertMaterial({ map: ceilingTexture, side: THREE.DoubleSide })
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(width / 2, TILE_SIZE, depth / 2);
    this.scene.add(ceiling);

    ENEMIES.forEach((definition) => {
      const material = new THREE.SpriteMaterial({
        map: this.loadPixelTexture(ASSET.enemies[definition.kind]),
        transparent: true,
        alphaTest: 0.1,
        depthWrite: false
      });
      const sprite = new THREE.Sprite(material);
      const position = new THREE.Vector3(definition.x, 1.4, definition.z);
      sprite.position.copy(position);
      sprite.scale.set(2.8, 2.1, 1);
      this.scene.add(sprite);

      this.enemies.push({
        id: definition.id,
        kind: definition.kind,
        sprite,
        position,
        health: definition.health,
        maxHealth: definition.health,
        speed: definition.speed,
        damage: definition.damage,
        attackCooldown: 0,
        alive: true
      });
    });

    this.camera.position.copy(this.playerPosition);
    this.updateCamera();
  }

  private loadPixelTexture(path: string, repeatX = 1, repeatY = 1): THREE.Texture {
    const texture = this.textureLoader.load(path);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    return texture;
  }

  private loop = (): void => {
    if (!this.running) {
      return;
    }

    const now = performance.now();
    const delta = Math.min((now - this.lastFrameAt) / 1000, MAX_DELTA);
    this.lastFrameAt = now;

    this.update(delta);
    this.renderer.render(this.scene, this.camera);
    this.rafId = requestAnimationFrame(this.loop);
  };

  private update(delta: number): void {
    this.yaw -= this.input.consumeMouseDeltaX() * MOUSE_SENSITIVITY;
    this.pitch = THREE.MathUtils.clamp(this.pitch - this.input.consumeMouseDeltaY() * MOUSE_SENSITIVITY, -PITCH_LIMIT, PITCH_LIMIT);

    if (this.input.consumeUse()) {
      this.tryUseDoor();
    }

    if (this.input.consumeAttack()) {
      this.tryAttack();
    }

    this.movePlayer(delta);
    this.updateProjectiles(delta);
    this.updateEnemies(delta);
    this.updateCamera();
    this.updateUi(delta);
  }

  private movePlayer(delta: number): void {
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const wish = new THREE.Vector3();

    if (this.input.isDown('KeyW')) {
      wish.add(forward);
    }
    if (this.input.isDown('KeyS')) {
      wish.sub(forward);
    }
    if (this.input.isDown('KeyA')) {
      wish.sub(right);
    }
    if (this.input.isDown('KeyD')) {
      wish.add(right);
    }

    if (wish.lengthSq() === 0) {
      return;
    }

    wish.normalize();
    const speed = this.input.isDown('ShiftLeft') || this.input.isDown('ShiftRight') ? 7.4 : 4.8;
    const stepX = wish.x * speed * delta;
    const stepZ = wish.z * speed * delta;
    const nextX = this.playerPosition.x + stepX;
    const nextZ = this.playerPosition.z + stepZ;

    if (!isBlocked(nextX, this.playerPosition.z, PLAYER_RADIUS)) {
      this.playerPosition.x = nextX;
    }
    if (!isBlocked(this.playerPosition.x, nextZ, PLAYER_RADIUS)) {
      this.playerPosition.z = nextZ;
    }
  }

  private updateEnemies(delta: number): void {
    const playerFlat = new THREE.Vector3(this.playerPosition.x, 1.35, this.playerPosition.z);

    for (const enemy of this.enemies) {
      if (!enemy.alive) {
        continue;
      }

      enemy.attackCooldown = Math.max(0, enemy.attackCooldown - delta);
      const toPlayer = playerFlat.clone().sub(enemy.position);
      const distance = toPlayer.length();

      if (distance < 18 && distance > 1.45) {
        toPlayer.normalize();
        const nextX = enemy.position.x + toPlayer.x * enemy.speed * delta;
        const nextZ = enemy.position.z + toPlayer.z * enemy.speed * delta;

        if (!isBlocked(nextX, enemy.position.z, 0.45)) {
          enemy.position.x = nextX;
        }
        if (!isBlocked(enemy.position.x, nextZ, 0.45)) {
          enemy.position.z = nextZ;
        }
      }

      if (distance <= 1.65 && enemy.attackCooldown === 0) {
        this.health = Math.max(0, this.health - enemy.damage);
        enemy.attackCooldown = 1.25;
        this.flashLight.intensity = 9;
        this.setStatus('Hit by the vault dead');
      }

      enemy.sprite.position.copy(enemy.position);
      enemy.sprite.lookAt(this.camera.position);
    }

    if (this.health <= 0) {
      this.health = 100;
      this.playerPosition.set(START_POSITION.x, PLAYER_HEIGHT, START_POSITION.z);
      this.yaw = START_YAW;
      this.pitch = 0;
      this.setStatus('The ward revives you at the entrance');
    }
  }

  private updateCamera(): void {
    this.camera.position.copy(this.playerPosition);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.flashLight.position.copy(this.playerPosition);
    this.flashLight.position.y = 2.2;
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - 0.5);
  }

  private tryUseDoor(): void {
    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);

    if (!carveDoorNear(this.playerPosition.x, this.playerPosition.z, forwardX, forwardZ)) {
      this.setStatus('No latch in reach');
      return;
    }

    const hit = new THREE.Raycaster(
      this.playerPosition,
      new THREE.Vector3(forwardX, 0, forwardZ).normalize(),
      0,
      TILE_SIZE * 1.6
    );
    const mesh = hit.intersectObjects(this.scene.children, false).find((entry) => entry.object.userData.tile);

    if (mesh) {
      this.scene.remove(mesh.object);
    }

    this.sealsBroken += 1;
    this.setStatus('Stone seal opened');
  }

  private tryAttack(): void {
    const now = performance.now();

    if (now - this.lastAttackAt < 450) {
      return;
    }

    this.lastAttackAt = now;
    this.ui.weapon.classList.remove('weapon-swing');
    void this.ui.weapon.offsetWidth;
    this.ui.weapon.classList.add('weapon-swing');

    if (this.mana <= 0) {
      this.setStatus('No ember charges');
      return;
    }

    this.mana -= 1;
    this.spawnSlash();
    this.setStatus('Arc released');
  }

  private spawnSlash(): void {
    const direction = this.getLookDirection();
    const origin = this.playerPosition.clone().add(direction.clone().multiplyScalar(1.65));
    origin.y -= 0.12;

    const material = new THREE.SpriteMaterial({
      map: this.slashTexture,
      color: 0xfff0bd,
      transparent: true,
      opacity: 0.96,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(origin);
    sprite.scale.set(2.15, 1.12, 1);
    this.scene.add(sprite);

    this.projectiles.push({
      sprite,
      material,
      position: origin,
      velocity: direction.multiplyScalar(SLASH_SPEED),
      life: SLASH_LIFETIME,
      maxLife: SLASH_LIFETIME,
      damage: ATTACK_DAMAGE
    });

    this.flashLight.intensity = 13;
  }

  private updateProjectiles(delta: number): void {
    for (let index = this.projectiles.length - 1; index >= 0; index -= 1) {
      const projectile = this.projectiles[index];
      projectile.life -= delta;
      projectile.position.addScaledVector(projectile.velocity, delta);
      projectile.sprite.position.copy(projectile.position);
      projectile.sprite.lookAt(this.camera.position);
      projectile.sprite.scale.multiplyScalar(1 + delta * 0.9);
      projectile.material.opacity = Math.max(0, projectile.life / projectile.maxLife);

      if (projectile.life <= 0 || projectile.position.y < 0.18 || projectile.position.y > TILE_SIZE - 0.18 || isSolidTile(tileAtWorld(projectile.position.x, projectile.position.z))) {
        this.removeProjectile(index);
        continue;
      }

      const hit = this.findProjectileHit(projectile);
      if (hit) {
        this.damageEnemy(hit, projectile.damage);
        this.removeProjectile(index);
      }
    }
  }

  private findProjectileHit(projectile: SlashProjectile): EnemyState | undefined {
    let best: EnemyState | undefined;
    let bestDistance = Infinity;

    for (const enemy of this.enemies) {
      if (!enemy.alive) {
        continue;
      }

      const target = enemy.position.clone();
      target.y = 1.05;
      const distance = target.distanceTo(projectile.position);

      if (distance < SLASH_HIT_RADIUS && distance < bestDistance && this.hasLineOfSight(enemy.position)) {
        best = enemy;
        bestDistance = distance;
      }
    }

    return best;
  }

  private damageEnemy(enemy: EnemyState, damage: number): void {
    enemy.health -= damage;
    enemy.sprite.material.opacity = Math.max(0.35, enemy.health / enemy.maxHealth);

    if (enemy.health <= 0) {
      enemy.alive = false;
      enemy.sprite.visible = false;
      this.mana = Math.min(8, this.mana + 2);
      this.setStatus('Soul banished');
    } else {
      this.setStatus('Arc hit');
    }
  }

  private removeProjectile(index: number): void {
    const [projectile] = this.projectiles.splice(index, 1);
    this.scene.remove(projectile.sprite);
    projectile.material.dispose();
  }

  private hasLineOfSight(target: THREE.Vector3): boolean {
    const dx = target.x - this.playerPosition.x;
    const dz = target.z - this.playerPosition.z;
    const distance = Math.hypot(dx, dz);
    const steps = Math.ceil(distance / 0.6);

    for (let i = 1; i < steps; i += 1) {
      const t = i / steps;
      const x = this.playerPosition.x + dx * t;
      const z = this.playerPosition.z + dz * t;
      const tile = tileAtWorld(x, z);

      if (isSolidTile(tile)) {
        return false;
      }
    }

    return true;
  }

  private updateUi(delta: number): void {
    this.messageTimer = Math.max(0, this.messageTimer - delta);

    if (this.messageTimer === 0) {
      const alive = this.enemies.filter((enemy) => enemy.alive).length;
      this.ui.status.textContent = alive === 0 ? 'Vault cleansed' : 'Find the sealed exits';
    }

    this.ui.health.textContent = Math.ceil(this.health).toString();
    this.ui.mana.textContent = this.mana.toString();
    this.ui.seals.textContent = `${this.sealsBroken}/${SEAL_COUNT}`;
    this.drawMinimap();
  }

  private setStatus(message: string): void {
    this.ui.status.textContent = message;
    this.messageTimer = 2.2;
  }

  private drawMinimap(): void {
    const canvas = this.ui.minimap;
    const context = canvas.getContext('2d');

    if (!context) {
      return;
    }

    const size = canvas.width;
    const tileSize = Math.min(size / WORLD_MAP[0].length, size / WORLD_MAP.length);
    context.clearRect(0, 0, size, size);

    WORLD_MAP.forEach((row, rowIndex) => {
      row.forEach((tile, colIndex) => {
        if (tile === 0) {
          return;
        }

        context.fillStyle = tile === 2 ? '#b36a32' : tile === 3 ? '#72534d' : '#4f352d';
        context.fillRect(colIndex * tileSize, rowIndex * tileSize, tileSize - 1, tileSize - 1);
      });
    });

    context.fillStyle = '#ffcf6b';
    context.beginPath();
    context.arc((this.playerPosition.x / TILE_SIZE) * tileSize, (this.playerPosition.z / TILE_SIZE) * tileSize, 3, 0, Math.PI * 2);
    context.fill();
  }

  private createUi(): UiRefs {
    const root = document.createElement('div');
    root.className = 'hud';
    root.innerHTML = `
      <div class="hud-top">
        <div class="objective">
          <span class="objective-label">Ashen Vault</span>
          <span data-ui="status">Find the sealed exits</span>
        </div>
        <canvas class="minimap" data-ui="minimap" width="128" height="128" aria-label="Dungeon minimap"></canvas>
      </div>
      <div class="crosshair" aria-hidden="true"></div>
      <div class="weapon-wrap">
        <img class="weapon" data-ui="weapon" src="${ASSET.weapon}" alt="" />
      </div>
      <div class="hud-bottom">
        <span>HP <strong data-ui="health">100</strong></span>
        <span>Embers <strong data-ui="mana">8</strong></span>
        <span>Seals <strong data-ui="seals">0/${SEAL_COUNT}</strong></span>
      </div>
      <div class="start-overlay" data-ui="overlay">
        <div class="sigil"></div>
        <h1>Ashen Vault</h1>
        <p>Break the seals beneath the mountain and leave nothing restless behind.</p>
      </div>
    `;
    this.container.appendChild(root);

    const get = <T extends HTMLElement>(selector: string): T => {
      const element = root.querySelector<T>(selector);
      if (!element) {
        throw new Error(`Missing UI element: ${selector}`);
      }
      return element;
    };

    return {
      root,
      overlay: get<HTMLDivElement>('[data-ui="overlay"]'),
      health: get<HTMLSpanElement>('[data-ui="health"]'),
      mana: get<HTMLSpanElement>('[data-ui="mana"]'),
      seals: get<HTMLSpanElement>('[data-ui="seals"]'),
      status: get<HTMLSpanElement>('[data-ui="status"]'),
      weapon: get<HTMLImageElement>('[data-ui="weapon"]'),
      minimap: get<HTMLCanvasElement>('[data-ui="minimap"]')
    };
  }

  private requestPointerLock(): void {
    try {
      const request = this.container.requestPointerLock() as unknown as Promise<void> | void;

      if (request && typeof request.catch === 'function') {
        request.catch(() => this.disablePointerLockFallback());
      }
    } catch {
      this.disablePointerLockFallback();
    }
  }

  private activate(): void {
    this.active = true;
    this.input.setActive(true);
    this.ui.overlay.classList.add('hidden');
    this.setStatus('Find the sealed exits');
  }

  private canUsePointerLock(): boolean {
    return this.container.dataset.pointerLockFailed !== 'true';
  }

  private disablePointerLockFallback(): void {
    this.container.dataset.pointerLockFailed = 'true';
    this.setStatus('Find the sealed exits');
  }

  private installDebugHooks(): void {
    const target = window as typeof window & {
      __ashenVaultDebug?: () => {
        active: boolean;
        health: number;
        mana: number;
        yaw: number;
        pitch: number;
        look: { x: number; y: number; z: number };
        player: { x: number; z: number };
        aliveEnemies: number;
        projectiles: number;
        seals: number;
      };
    };

    target.__ashenVaultDebug = () => ({
      active: this.active,
      health: this.health,
      mana: this.mana,
      yaw: this.yaw,
      pitch: this.pitch,
      look: this.getLookDirection(),
      player: { x: this.playerPosition.x, z: this.playerPosition.z },
      aliveEnemies: this.enemies.filter((enemy) => enemy.alive).length,
      projectiles: this.projectiles.length,
      seals: this.sealsBroken
    });
  }

  private readonly resize = (): void => {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
  };

  private getLookDirection(): THREE.Vector3 {
    return new THREE.Vector3(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch)
    ).normalize();
  }

  private createDungeonTexture(kind: 'wall' | 'rock' | 'door' | 'floor' | 'ceiling'): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d');

    if (!context) {
      throw new Error('Canvas 2D context unavailable.');
    }

    context.imageSmoothingEnabled = false;
    this.paintTexture(context, kind);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(kind === 'floor' || kind === 'ceiling' ? 18 : 1, kind === 'floor' || kind === 'ceiling' ? 14 : 1);
    return texture;
  }

  private createSlashTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 32;
    const context = canvas.getContext('2d');

    if (!context) {
      throw new Error('Canvas 2D context unavailable.');
    }

    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, 64, 32);
    context.strokeStyle = '#fff4bb';
    context.lineWidth = 5;
    context.beginPath();
    context.arc(32, 16, 20, -0.95, 0.95);
    context.stroke();
    context.strokeStyle = '#6ee6ff';
    context.lineWidth = 2;
    context.beginPath();
    context.arc(31, 16, 16, -0.9, 0.9);
    context.stroke();
    context.fillStyle = 'rgba(255, 140, 48, 0.75)';
    context.fillRect(42, 14, 16, 4);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    return texture;
  }

  private paintTexture(context: CanvasRenderingContext2D, kind: 'wall' | 'rock' | 'door' | 'floor' | 'ceiling'): void {
    const palettes = {
      wall: ['#44231d', '#8e3f24', '#bf6230', '#df8a3a'],
      rock: ['#221b1c', '#4e3433', '#72534d', '#a26f5a'],
      door: ['#2a1711', '#68422b', '#a86b35', '#e3a64d'],
      floor: ['#241616', '#503126', '#7b4930', '#b36a32'],
      ceiling: ['#171113', '#302027', '#5a3434', '#8a4f35']
    }[kind];

    context.fillStyle = palettes[0];
    context.fillRect(0, 0, 64, 64);

    if (kind === 'floor') {
      for (let y = 0; y < 64; y += 16) {
        for (let x = 0; x < 64; x += 16) {
          context.fillStyle = (x + y) % 32 === 0 ? palettes[1] : palettes[2];
          context.fillRect(x + 1, y + 1, 14, 14);
          context.fillStyle = palettes[3];
          context.fillRect(x + 1, y + 1, 14, 2);
          context.fillRect(x + 1, y + 1, 2, 14);
          context.fillStyle = '#140d0d';
          context.fillRect(x, y + 15, 16, 1);
          context.fillRect(x + 15, y, 1, 16);
        }
      }
      return;
    }

    if (kind === 'ceiling') {
      for (let y = 0; y < 64; y += 16) {
        context.fillStyle = y % 32 === 0 ? palettes[1] : palettes[2];
        context.fillRect(0, y + 2, 64, 11);
        context.fillStyle = palettes[3];
        context.fillRect(0, y + 2, 64, 2);
      }
      return;
    }

    if (kind === 'door') {
      context.fillStyle = palettes[1];
      context.fillRect(6, 0, 52, 64);
      context.fillStyle = palettes[2];
      for (let x = 10; x < 58; x += 12) {
        context.fillRect(x, 0, 2, 64);
      }
      context.fillStyle = palettes[3];
      context.fillRect(8, 8, 48, 3);
      context.fillRect(8, 50, 48, 3);
      context.fillRect(46, 30, 5, 5);
      return;
    }

    const brickHeight = kind === 'rock' ? 13 : 12;
    for (let y = 0; y < 64; y += brickHeight) {
      const offset = y % (brickHeight * 2) === 0 ? 0 : 14;
      for (let x = -offset; x < 64; x += 28) {
        context.fillStyle = palettes[1 + ((x + y) % 3)];
        context.fillRect(x + 1, y + 1, 26, brickHeight - 2);
        context.fillStyle = palettes[3];
        context.fillRect(x + 1, y + 1, 26, 2);
        context.fillStyle = '#120b0b';
        context.fillRect(x, y + brickHeight - 1, 28, 1);
        context.fillRect(x + 27, y, 1, brickHeight);
      }
    }
  }
}
