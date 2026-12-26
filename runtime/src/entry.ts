// Entry of the scene bundle: dist/dc-kit.js puts the API on window.DC.
import { api } from "./mount";

(window as unknown as { DC: typeof api }).DC = api;