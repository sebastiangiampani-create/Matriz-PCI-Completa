// Fixture exclusivamente sintético. No declara la especialidad de ninguna escuela real.
import { legado as base } from './legado-duplicado-mismo-nivel.mjs';
export const escuela = 9999;
export const especialidad = 'computacion';
export const legado = { ...structuredClone(base), profile: 'tecnica' };
