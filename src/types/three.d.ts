/* Three.js ships as a JavaScript runtime. Keep its dynamic API local to the renderer;
   the surrounding calculator remains strictly typed and Vite handles the module. */
declare module "three" {
  const THREE: any;
  export = THREE;
}
