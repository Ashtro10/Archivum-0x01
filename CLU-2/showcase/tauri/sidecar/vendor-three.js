// CLU: three.js and its OrbitControls as one script for saved 3D scenes (scene3d.mjs inlines it). Built by esbuild
// (bundle.sh, or vendor.mjs on first use in development) into a global window.CLU3D = { THREE, OrbitControls }.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
window.CLU3D = { THREE, OrbitControls };
