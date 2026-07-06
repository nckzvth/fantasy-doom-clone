import { FantasyDoomGame } from './game/FantasyDoomGame';
import './styles.css';

const app = document.querySelector<HTMLDivElement>('#app');

if (!app) {
  throw new Error('Missing #app root');
}

const game = new FantasyDoomGame(app);
game.start();
