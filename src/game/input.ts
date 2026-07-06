export class InputController {
  private readonly keys = new Set<string>();
  private mouseDeltaX = 0;
  private mouseDeltaY = 0;
  private queuedAttack = false;
  private queuedUse = false;
  private active = false;
  private lastClientX: number | undefined;

  constructor(private readonly target: HTMLElement) {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousemove', this.handleMouseMove);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('blur', this.handleBlur);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('blur', this.handleBlur);
  }

  setActive(active: boolean): void {
    this.active = active;

    if (!active) {
      this.keys.clear();
      this.lastClientX = undefined;
    } else {
      this.lastClientX = undefined;
    }
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  consumeMouseDeltaX(): number {
    const delta = this.mouseDeltaX;
    this.mouseDeltaX = 0;
    return delta;
  }

  consumeMouseDeltaY(): number {
    const delta = this.mouseDeltaY;
    this.mouseDeltaY = 0;
    return delta;
  }

  consumeAttack(): boolean {
    const attack = this.queuedAttack;
    this.queuedAttack = false;
    return attack;
  }

  consumeUse(): boolean {
    const use = this.queuedUse;
    this.queuedUse = false;
    return use;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) {
      return;
    }

    const key = this.normalizeKey(event);

    if (key === 'KeyE') {
      this.queuedUse = true;
    }

    if (key === 'Escape') {
      document.exitPointerLock();
    }

    if (this.isGameKey(key)) {
      event.preventDefault();
    }

    this.keys.add(key);
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(this.normalizeKey(event));
  };

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (document.pointerLockElement === this.target) {
      this.mouseDeltaX += event.movementX;
      this.mouseDeltaY += event.movementY;
      return;
    }

    if (this.active) {
      if (this.lastClientX !== undefined) {
        const fallbackDelta = event.movementX || event.clientX - this.lastClientX;
        this.mouseDeltaX += fallbackDelta;
      }

      this.lastClientX = event.clientX;
      this.mouseDeltaY += event.movementY;
    }
  };

  private readonly handleMouseDown = (event: MouseEvent): void => {
    if (!this.active) {
      return;
    }

    if (event.button === 0) {
      this.queuedAttack = true;
      this.lastClientX = event.clientX;
    }
  };

  private readonly handleBlur = (): void => {
    this.keys.clear();
    this.lastClientX = undefined;
  };

  private normalizeKey(event: KeyboardEvent): string {
    if (event.code) {
      return event.code;
    }

    switch (event.key.toLowerCase()) {
      case 'w':
        return 'KeyW';
      case 'a':
        return 'KeyA';
      case 's':
        return 'KeyS';
      case 'd':
        return 'KeyD';
      case 'e':
        return 'KeyE';
      case 'shift':
        return 'ShiftLeft';
      case 'escape':
        return 'Escape';
      default:
        return event.key;
    }
  }

  private isGameKey(key: string): boolean {
    return key === 'KeyW' || key === 'KeyA' || key === 'KeyS' || key === 'KeyD' || key === 'KeyE' || key === 'ShiftLeft' || key === 'ShiftRight';
  }
}
