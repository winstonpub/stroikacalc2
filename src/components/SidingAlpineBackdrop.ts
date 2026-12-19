import * as THREE from "three";

/** Sky gradient only. Mountains are fixed geometry in the landscape. */
export function createAlpineBackdrop() {
  const canvas=document.createElement("canvas");
  canvas.width=8;canvas.height=256;
  const ctx=canvas.getContext("2d")!;
  const sky=ctx.createLinearGradient(0,0,0,256);
  sky.addColorStop(0,"#a9c7dc");sky.addColorStop(.55,"#dce8ed");
  sky.addColorStop(.75,"#e3e9df");sky.addColorStop(1,"#d8dfce");
  ctx.fillStyle=sky;ctx.fillRect(0,0,8,256);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  return texture;
}

/** Match the ground below the projected horizon to the landscape. */
export function updateAlpineHorizon(texture:THREE.CanvasTexture,horizon:number) {
  if(texture.userData.horizon===horizon)return;
  texture.userData.horizon=horizon;
  const canvas=texture.image as HTMLCanvasElement;
  const ctx=canvas.getContext("2d")!;
  const h=canvas.height,stop=Math.max(.001,Math.min(.999,horizon));
  const gradient=ctx.createLinearGradient(0,0,0,h);
  gradient.addColorStop(0,horizon<=0?"#c3d0b4":"#a9c7dc");
  if(horizon>0)gradient.addColorStop(Math.max(0,stop-.08),"#dce8ed");
  gradient.addColorStop(stop,"#c3d0b4");
  gradient.addColorStop(1,"#b6c69e");
  ctx.fillStyle=gradient;ctx.fillRect(0,0,canvas.width,h);
  texture.needsUpdate=true;
}

/** A stationary, snow-capped height field beyond the woodland. */
export function createMountainRange() {
  const hash=(x:number,z:number)=>{
    const n=Math.sin(x*127.1+z*311.7+17.3)*43758.5453;
    return n-Math.floor(n);
  };
  const noise=(x:number,z:number)=>{
    const a=Math.floor(x),b=Math.floor(z),u=x-a,v=z-b;
    const s=u*u*(3-2*u),t=v*v*(3-2*v);
    return (hash(a,b)*(1-s)+hash(a+1,b)*s)*(1-t)+(hash(a,b+1)*(1-s)+hash(a+1,b+1)*s)*t;
  };
  const geometry=new THREE.PlaneGeometry(360,58,240,48);
  geometry.rotateX(-Math.PI/2);
  const pos=geometry.getAttribute("position");
  const colors:number[]=[];
  const rock=new THREE.Color("#83979a"),snow=new THREE.Color("#e7eef0"),base=new THREE.Color("#a4b39b");
  for(let i=0;i<pos.count;i++) {
    const x=pos.getX(i),localZ=pos.getZ(i),z=localZ-94;
    const edge=Math.max(0,1-Math.abs(localZ)/29);
    const ridge=1-Math.abs(2*noise(x*.045,z*.045)-1);
    const peaks=.38+.62*(1-Math.abs(2*noise(x*.065,3)-1));
    const height=30*Math.pow(edge,1.15)*peaks*(.48+.52*ridge)
      + 3.8*edge*noise(x*.24,z*.24)+1.2*edge*noise(x*.51,z*.51);
    pos.setXYZ(i,x,height-.25,z);
    const color=base.clone().lerp(rock,Math.min(1,height/5))
      .lerp(snow,Math.max(0,Math.min(1,(height-15-noise(x*.3,z*.3)*4)/2)));
    colors.push(color.r,color.g,color.b);
  }
  geometry.setAttribute("color",new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,flatShading:true,side:THREE.DoubleSide});
  // Atmospheric perspective is based on world distance and remains stable while orbiting.
  material.onBeforeCompile=shader=>{
    shader.vertexShader="varying float vRangeDistance;\n"+shader.vertexShader.replace(
      "#include <project_vertex>","#include <project_vertex>\nvRangeDistance=length((modelMatrix*vec4(position,1.)).xz);");
    shader.fragmentShader="varying float vRangeDistance;\n"+shader.fragmentShader.replace(
      "#include <opaque_fragment>","outgoingLight=mix(outgoingLight,vec3(.49,.58,.56),.15+ .18*smoothstep(70.,125.,vRangeDistance));\n#include <opaque_fragment>");
  };
  return new THREE.Mesh(geometry,material);
}
