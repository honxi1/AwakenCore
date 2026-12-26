// Import the math modules directly. The rendering entry point initializes
// a browser loading manager and expects a DOM AbortController at module load.
export * as MathUtils from '../node_modules/three/src/math/MathUtils.js';
export {Matrix4} from '../node_modules/three/src/math/Matrix4.js';
export {Vector3} from '../node_modules/three/src/math/Vector3.js';
export {Quaternion} from '../node_modules/three/src/math/Quaternion.js';
