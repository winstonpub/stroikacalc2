import { createAlpineBackdrop, createMountainRange, updateAlpineHorizon } from "./SidingAlpineBackdrop";
import { createSidingLandscape } from "./SidingLandscape";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { getSidingPanelColor, getTrimColor, type SidingInput } from "../data/siding";
import { outwardEdgeNormal, type RoomPoint } from "../data/roomPolygon";
import { innerContour, profileHeightAt, type WallProfile } from "../data/sidingWall3D";
import { makeMap } from "./GrilyatoSurfaces";
import { sidingCornerTrim } from "../data/sidingPerimeter";
import { sidingProfileSpans } from "../data/sidingProfileSpans";

type Wall = {
  index: number; included: boolean; length: number; input: SidingInput;
  profile: WallProfile; seams: number[];
};
type Model = { points: RoomPoint[]; inner: RoomPoint[]; walls: Wall[] };
export type SidingSceneParts = {cladding:boolean;openings:boolean;profiles:boolean};

function sidingMap() {
  const c = document.createElement("canvas");
  c.width = 1024; c.height = 256;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, c.height);
  for (const [p, v] of [[0,225],[.035,248],[.43,242],[.48,225],[.50,194],[.54,249],[.94,240],[.98,220],[1,185]]) {
    g.addColorStop(p, `rgb(${v},${v},${v})`);
  }
  ctx.fillStyle = g; ctx.fillRect(0,0,c.width,c.height);
  let seed = 8137;
  const random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for (let i=0;i<190;i++) {
    const y=random()*256, phase=random()*Math.PI*2;
    ctx.beginPath();
    for(let x=0;x<=1024;x+=16) {
      const yy=y+1.5*Math.sin(x*Math.PI/128+phase)+.6*Math.sin(x*Math.PI/64+phase);
      if(x===0)ctx.moveTo(x,yy); else ctx.lineTo(x,yy);
    }
    ctx.strokeStyle = random()<.5 ? "rgba(70,70,70,.09)" : "rgba(255,255,255,.17)";
    ctx.lineWidth=.5+random()*.8; ctx.stroke();
  }
  return c;
}

function texture(canvas: HTMLCanvasElement, rx: number, ry: number, color = false) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS=t.wrapT=THREE.RepeatWrapping;
  t.repeat.set(rx,ry);
  if(color)t.colorSpace=THREE.SRGBColorSpace;
  t.anisotropy=4;
  return t;
}

/** Exterior view. The camera follows the same orthographic projection as the plan labels. */
export default function SidingExteriorWebGL({model, yaw, elevation, viewBox, selected, onReady, parts}: {
  model: Model; yaw: number; elevation: number; viewBox: string; selected: number;
  onReady: (ready: boolean) => void; parts:SidingSceneParts;
}) {
  const host=useRef<HTMLDivElement>(null);
  const engine=useRef<{renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera; root: THREE.Group; draw: ()=>void; updateParts?:()=>void; updateLandscape?: (cameraPosition:THREE.Vector3,yaw:number)=>void} | null>(null);
  const partsRef=useRef(parts);partsRef.current=parts;
  const view=useRef({yaw,elevation,viewBox});
  view.current={yaw,elevation,viewBox};
  // Window edits leave the landscape unchanged.
  const landscapeSpec=JSON.stringify({
    points:model.points,
    height:Math.max(2.2,...model.walls.map(wall=>Math.min(...wall.profile.map(p=>p.z))))
  });

  useEffect(()=>{
    const el=host.current;
    if(!el)return;
    let renderer: THREE.WebGLRenderer;
    try { renderer=new THREE.WebGLRenderer({antialias:true, alpha:false, powerPreference:"high-performance"}); }
    catch { onReady(false); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1,1.5));
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.0;
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=THREE.PCFShadowMap;
    el.appendChild(renderer.domElement);
    const scene=new THREE.Scene();
    const backdrop=createAlpineBackdrop();
    const distanceScene=new THREE.Scene();
    distanceScene.background=backdrop;
    const mountains=createMountainRange();
    const mountainGroup=new THREE.Group();
    for(let i=-1;i<=1;i++) {
      const ridge=mountains.clone();
      ridge.rotation.y=i*Math.PI/3;
      ridge.scale.y=.36+Math.abs(i)*.07;
      mountainGroup.add(ridge);
    }
    distanceScene.add(mountainGroup);
    distanceScene.add(new THREE.HemisphereLight("#edf4ff","#85847f",1.25));
    const mountainSun=new THREE.DirectionalLight("#fff0d9",2.4);
    mountainSun.position.set(12,24,15);distanceScene.add(mountainSun);
    const distanceCamera=new THREE.PerspectiveCamera(48,1,.1,1000);
    const landscapeCamera=new THREE.PerspectiveCamera(48,1,.1,1000);
    distanceCamera.position.set(0,3,0);
    const envCanvas=document.createElement("canvas");
    envCanvas.width=512;envCanvas.height=256;
    const ec=envCanvas.getContext("2d")!;
    const sky=ec.createLinearGradient(0,0,0,256);
    sky.addColorStop(0,"#a4bfda");sky.addColorStop(.42,"#e8f1f8");
    sky.addColorStop(.51,"#c4cbd0");sky.addColorStop(1,"#777e83");
    ec.fillStyle=sky;ec.fillRect(0,0,512,256);
    ec.fillStyle="rgba(255,255,255,.72)";
    ec.fillRect(65,46,105,22);ec.fillRect(310,60,74,15);
    const env=new THREE.CanvasTexture(envCanvas);
    env.mapping=THREE.EquirectangularReflectionMapping;env.colorSpace=THREE.SRGBColorSpace;
    scene.environment=env;scene.environmentIntensity=.35;
    const camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,3000);
    const root=new THREE.Group(); scene.add(root);
    const hemi=new THREE.HemisphereLight("#edf4ff","#85847f",1.25);
    hemi.layers.enable(1);scene.add(hemi);
    const sun=new THREE.DirectionalLight("#fff0d9",2.4);
    sun.position.set(12,24,15); sun.castShadow=true;
    sun.shadow.mapSize.set(2048,2048);
    sun.shadow.bias=-.00015; sun.shadow.normalBias=.018;
    sun.layers.enable(1);scene.add(sun,sun.target);
    const fill=new THREE.DirectionalLight("#d5e5ff",.65);
    fill.position.set(-12,10,-10);fill.layers.enable(1);fill.userData.sitePosition=fill.position.clone();scene.add(fill);
    const right=new THREE.Vector3(1,0,-1).normalize();
    const draw=()=>{
      const w=el.clientWidth,h=el.clientHeight;
      if(!w||!h)return;
      const [x,y,bw,bh]=view.current.viewBox.split(" ").map(Number);
      if(!Number.isFinite(bw)||!Number.isFinite(bh)||bw<=0||bh<=0)return;
      const angle=view.current.elevation*Math.PI/180;
      const dir=new THREE.Vector3(Math.cos(angle)/Math.SQRT2,Math.sin(angle),Math.cos(angle)/Math.SQRT2);
      const up=new THREE.Vector3().crossVectors(dir,right).normalize();
      const k=42*Math.sqrt(1.5);
      const worldH=Math.max(bh,bw*h/w)/k;
      const worldW=worldH*w/h;
      const target=right.clone().multiplyScalar((x+bw/2)/k)
        .addScaledVector(up,-(y+bh/2)/k);
      camera.position.copy(target).addScaledVector(dir,1000);
      camera.up.set(0,1,0);camera.lookAt(target);
      camera.left=-worldW/2;camera.right=worldW/2;
      camera.top=worldH/2;camera.bottom=-worldH/2;
      camera.updateProjectionMatrix();
      root.rotation.y=-view.current.yaw*Math.PI/180;
      // The sun remains fixed over the site as the viewing angle changes.
      const axis=new THREE.Vector3(0,1,0);
      for(const light of [sun,fill]) {
        const base=light.userData.sitePosition as THREE.Vector3|undefined;
        if(base)light.position.copy(base).applyAxisAngle(axis,root.rotation.y);
      }
      renderer.setSize(w,h,false);
      const landscapeDistance=Math.max(80,worldH*2);
      landscapeCamera.position.copy(target).addScaledVector(dir,landscapeDistance);
      landscapeCamera.lookAt(target);
      landscapeCamera.fov=2*Math.atan(worldH/(2*landscapeDistance))*180/Math.PI;
      landscapeCamera.aspect=w/h;landscapeCamera.updateProjectionMatrix();
      distanceCamera.quaternion.copy(landscapeCamera.quaternion);
      distanceCamera.fov=2*Math.atan(worldH/(2*Math.max(18,worldH*.85)))*180/Math.PI;
      distanceCamera.aspect=w/h;distanceCamera.updateProjectionMatrix();
      const horizon=.5-Math.tan(angle)/(2*Math.tan(THREE.MathUtils.degToRad(distanceCamera.fov/2)));
      updateAlpineHorizon(backdrop,horizon);
      mountainGroup.rotation.y=root.rotation.y;
      engine.current?.updateLandscape?.(landscapeCamera.position,view.current.yaw);
      renderer.autoClear=false;
      renderer.clear();
      renderer.render(distanceScene,distanceCamera);
      renderer.clearDepth();
      landscapeCamera.layers.set(1);
      renderer.render(scene,landscapeCamera);
      renderer.clearDepth();
      // Use the same projection for the house and its ground contact.
      landscapeCamera.layers.set(0);
      renderer.render(scene,landscapeCamera);
      renderer.autoClear=true;
    };
    engine.current={renderer,scene,camera,root,draw};
    const resize=new ResizeObserver(draw);resize.observe(el);
    onReady(true);
    return ()=>{
      resize.disconnect();env.dispose();backdrop.dispose();mountains.geometry.dispose();mountains.material.dispose();renderer.dispose();renderer.domElement.remove();
      engine.current=null;
    };
  },[onReady]);

  useEffect(()=>{
    const e=engine.current;if(!e)return;
    const {points,height}=JSON.parse(landscapeSpec) as {points:RoomPoint[];height:number};
    const landscape=createSidingLandscape(points,height);
    landscape.group.traverse(object=>object.layers.set(object.userData.houseAttached?0:1));
    e.root.add(landscape.group);e.updateLandscape=landscape.update;e.draw();
    return ()=>{
      e.root.remove(landscape.group);e.updateLandscape=undefined;landscape.dispose();
    };
  },[landscapeSpec]);

  useEffect(()=>{
    const e=engine.current;
    if(!e)return;
    const {scene}=e;
    const root=new THREE.Group();e.root.add(root);
    const resources: (THREE.BufferGeometry|THREE.Material|THREE.Texture)[]=[];
    const keep=<T extends THREE.BufferGeometry|THREE.Material|THREE.Texture>(v:T):T=>{resources.push(v);return v;};
    const canvas=sidingMap();
    const sidingColorMap=keep(texture(canvas,1/1.6,1/.203,true));
    const sidingBump=keep(texture(canvas,1/1.6,1/.203));
    const concrete=makeMap("castConcrete");
    const concreteCanvas=concrete.image as HTMLCanvasElement;
    const ctx=concreteCanvas.getContext("2d")!;
    const pixels=ctx.getImageData(0,0,concreteCanvas.width,concreteCanvas.height);
    let avg=0;
    for(let i=0;i<pixels.data.length;i+=4)avg+=pixels.data[i];
    avg/=pixels.data.length/4;
    for(let i=0;i<pixels.data.length;i+=4) {
      const v=Math.max(0,Math.min(255,238+(pixels.data[i]-avg)*.48));
      pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=v;
    }
    ctx.putImageData(pixels,0,0);
    concrete.repeat.set(1/3.2,1/3.2);concrete.colorSpace=THREE.SRGBColorSpace;
    keep(concrete);
    const concreteBump=keep(texture(concreteCanvas,1/3.2,1/3.2));
    const floorFinish=keep(makeMap("laminate"));
    const innerMat=keep(new THREE.MeshStandardMaterial({
      color:"#d6dade",roughness:1,metalness:0,side:THREE.DoubleSide
    }));
    const edgeMat=keep(new THREE.MeshStandardMaterial({color:"#b9bfc2",roughness:.9,side:THREE.DoubleSide}));
    const concreteMat=keep(new THREE.MeshStandardMaterial({color:"#d6dade",map:concrete,bumpMap:concreteBump,bumpScale:.065,roughness:.94,side:THREE.DoubleSide}));
    const glass=keep(new THREE.MeshPhysicalMaterial({color:"#a6bfca",roughness:.14,metalness:.12,transparent:true,opacity:.70,side:THREE.DoubleSide,depthWrite:false}));
    const extent=Math.max(12,...model.points.map(p=>Math.hypot(p.x,p.y)*2));
    const floorShape=new THREE.Shape();
    model.points.forEach((p,i)=>{ if(i===0)floorShape.moveTo(p.x,-p.y); else floorShape.lineTo(p.x,-p.y); });
    floorShape.closePath();
    const floor=new THREE.Mesh(keep(new THREE.ShapeGeometry(floorShape)),keep(new THREE.MeshStandardMaterial({
      color:new THREE.Color("#825b3d").multiplyScalar(1.32),
      map:floorFinish,bumpMap:floorFinish,bumpScale:.012,roughness:.98,side:THREE.DoubleSide
    })));
    floor.rotation.x=-Math.PI/2;floor.position.y=-.01;floor.receiveShadow=true;root.add(floor);
    const sun=scene.children.find(o=>o instanceof THREE.DirectionalLight && o.castShadow) as THREE.DirectionalLight|undefined;
    if(sun) {
      sun.position.set(-extent*1.1,extent*1.8,-extent*.7);
      sun.userData.sitePosition=sun.position.clone();
      const c=sun.shadow.camera;
      c.left=c.bottom=-extent;c.right=c.top=extent;c.near=.1;c.far=extent*8;c.updateProjectionMatrix();
      e.renderer.shadowMap.needsUpdate=true;
    }
    for(const wall of model.walls) {
      const a=model.points[wall.index], b=model.points[(wall.index+1)%model.points.length];
      // The facade's local origin is b, matching wallPoint's coordinate convention.
      const len=Math.hypot(a.x-b.x,a.y-b.y);
      if(len<.001)continue;
      const normal=outwardEdgeNormal(model.points,wall.index);
      const basis=new THREE.Matrix4().makeBasis(
        new THREE.Vector3((a.x-b.x)/len,0,(a.y-b.y)/len),
        new THREE.Vector3(0,1,0),
        new THREE.Vector3(normal.x,0,normal.y)
      );
      basis.setPosition(b.x,0,b.y);
      const group=new THREE.Group(); group.matrixAutoUpdate=false;group.matrix.copy(basis);root.add(group);
      const shape=new THREE.Shape();
      shape.moveTo(0,0);shape.lineTo(len,0);
      for(const p of [...wall.profile].reverse())shape.lineTo(p.x*len,p.z);
      shape.closePath();
      const openings=wall.input.openings.filter(o=>o.x>=0 && o.x+o.width<=len+.001 && o.height>0);
      for(const o of openings) {
        const hole=new THREE.Path();
        const y0=Math.max(.001,o.y),y1=y0+o.height;
        hole.moveTo(o.x,y0);hole.lineTo(o.x,y1);hole.lineTo(o.x+o.width,y1);hole.lineTo(o.x+o.width,y0);hole.closePath();
        shape.holes.push(hole);
      }
      const outerGeom=keep(new THREE.ShapeGeometry(shape));
      const outerMat=wall.included
        ? keep(new THREE.MeshStandardMaterial({color:getSidingPanelColor(wall.input.colorId).scheme.panel,map:sidingColorMap,bumpMap:sidingBump,bumpScale:.025,roughness:.69,side:THREE.DoubleSide}))
        : concreteMat;
      const outer=new THREE.Mesh(outerGeom,outerMat);outer.castShadow=true;outer.receiveShadow=true;group.add(outer);
      if(wall.included) {
        outer.userData.sidingPart="cladding";
        outer.userData.baseMaterial=concreteMat;outer.userData.detailMaterial=outerMat;
      }
      if(wall.included) {
        // Two shallow laps per 203 mm panel. Split at openings and gable edges.
        const positions:number[]=[], uvs:number[]=[];
        const pitch=.203/2, maxH=Math.max(...wall.profile.map(p=>p.z));
        const add=(x:number,y:number,z:number)=>{positions.push(x,y,z);uvs.push(x,y);};
        for(let row=0;row*pitch<maxH;row++) {
          const bottom=row*pitch, top=Math.min(maxH,(row+1)*pitch);
          const ys=[bottom,top,...openings.flatMap(o=>[o.y,o.y+o.height]).filter(y=>y>bottom&&y<top)].sort((a,b)=>a-b);
          for(let j=1;j<ys.length;j++) {
            const lo=ys[j-1],hi=ys[j],mid=(lo+hi)/2;
            const cuts=[0,len,...wall.profile.map(p=>p.x*len),...openings.flatMap(o=>[o.x,o.x+o.width])];
            for(let k=1;k<wall.profile.length;k++) {
              const a=wall.profile[k-1],b=wall.profile[k];
              if(a.z!==b.z)for(const y of [lo,hi]) {
                const t=(y-a.z)/(b.z-a.z);
                if(t>0&&t<1)cuts.push((a.x+t*(b.x-a.x))*len);
              }
            }
            const xs=[...new Set(cuts)].sort((a,b)=>a-b);
            for(let k=1;k<xs.length;k++) {
              const l=xs[k-1],r=xs[k],xm=(l+r)/2;
              if(r-l<.00001 || openings.some(o=>xm>o.x&&xm<o.x+o.width&&mid>o.y&&mid<o.y+o.height))continue;
              const tl=Math.min(hi,profileHeightAt(wall.profile,l/len));
              const tr=Math.min(hi,profileHeightAt(wall.profile,r/len));
              if(tl<=lo&&tr<=lo)continue;
              const yl=Math.max(lo,tl),yr=Math.max(lo,tr);
              const z=(y:number)=>.009+.022*(1-(y-bottom)/pitch);
              add(l,lo,z(lo));add(r,lo,z(lo));add(r,yr,z(yr));
              add(l,lo,z(lo));add(r,yr,z(yr));add(l,yl,z(yl));
              if(Math.abs(lo-bottom)<.00001) {
                add(l,lo,.001);add(r,lo,.001);add(r,lo,z(lo));
                add(l,lo,.001);add(r,lo,z(lo));add(l,lo,z(lo));
              }
            }
          }
        }
        const laps=keep(new THREE.BufferGeometry());
        laps.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
        laps.setAttribute("uv",new THREE.Float32BufferAttribute(uvs,2));laps.computeVertexNormals();
        const face=new THREE.Mesh(laps,outerMat);face.castShadow=true;face.receiveShadow=true;
        face.userData.sidingPart="cladding";group.add(face);
      }
      // Offset faces meet at the intersections of the neighbouring wall planes.
      // Independent rectangular extrusions leave gaps at re-entrant corners.
      const tangent=new THREE.Vector2((a.x-b.x)/len,(a.y-b.y)/len);
      const innerA=model.inner[wall.index], innerB=model.inner[(wall.index+1)%model.points.length];
      const innerX=(p:RoomPoint)=>(p.x-b.x)*tangent.x+(p.y-b.y)*tangent.y;
      const startX=innerX(innerB), endX=innerX(innerA);
      // Only the wall ends move to the mitre. Openings keep their facade coordinates.
      const innerAt=(x:number)=>x<=.00001?startX:x>=len-.00001?endX:x;
      const innerShape=new THREE.Shape();
      innerShape.moveTo(startX,0);innerShape.lineTo(endX,0);
      for(const p of [...wall.profile].reverse())innerShape.lineTo(innerAt(p.x*len),p.z);
      innerShape.closePath();
      for(const o of openings) {
        const hole=new THREE.Path(),y0=Math.max(.001,o.y),y1=y0+o.height;
        const l=Math.max(startX,o.x),r=Math.min(endX,o.x+o.width);
        if(r<=l)continue;
        hole.moveTo(l,y0);hole.lineTo(l,y1);hole.lineTo(r,y1);hole.lineTo(r,y0);hole.closePath();
        innerShape.holes.push(hole);
      }
      const innerGeom=keep(new THREE.ShapeGeometry(innerShape));
      const pos=innerGeom.getAttribute("position");
      const distances:number[]=[];
      for(let i=0;i<pos.count;i++)distances.push(Math.max(0,pos.getX(i)-startX),Math.max(0,endX-pos.getX(i)));
      innerGeom.setAttribute("cornerDistance",new THREE.Float32BufferAttribute(distances,2));
      const shadedInner=keep(innerMat.clone());
      shadedInner.customProgramCacheKey=()=>"siding-interior-corner";
      shadedInner.onBeforeCompile=(shader)=>{
        shader.vertexShader="attribute vec2 cornerDistance; varying vec2 vCornerDistance;\n"+shader.vertexShader.replace(
          "#include <begin_vertex>","#include <begin_vertex>\nvCornerDistance=cornerDistance;");
        shader.fragmentShader="varying vec2 vCornerDistance;\n"+shader.fragmentShader.replace(
          "#include <opaque_fragment>",
          "float dc=max(0.,min(vCornerDistance.x,vCornerDistance.y)); outgoingLight*=1.-.17*exp(-dc*5.)-.13*exp(-dc*32.);\n#include <opaque_fragment>");
      };
      const inner=new THREE.Mesh(innerGeom,shadedInner);
      inner.position.z=-.2;inner.receiveShadow=true;inner.castShadow=true;group.add(inner);
      const sidePositions:number[]=[];
      const quad=(a:number[],b:number[],c:number[],d:number[])=>sidePositions.push(...a,...b,...c,...a,...c,...d);
      for(let j=1;j<wall.profile.length;j++) {
        const a=wall.profile[j-1],b=wall.profile[j];
        quad([a.x*len,a.z,0],[b.x*len,b.z,0],[innerAt(b.x*len),b.z,-.2],[innerAt(a.x*len),a.z,-.2]);
      }
      // Reveal surfaces around each opening connect the outer and inner faces.
      for(const o of openings) {
        if(o.kind==="door")continue; // Door reveals use the selected trim material below.
        const y0=Math.max(.001,o.y),y1=y0+o.height,x0=o.x,x1=o.x+o.width;
        const corners=[[x0,y0],[x1,y0],[x1,y1],[x0,y1]];
        for(let j=0;j<4;j++) {
          const [a,b]=[corners[j],corners[(j+1)%4]];
          quad([a[0],a[1],0],[b[0],b[1],0],[innerAt(b[0]),b[1],-.2],[innerAt(a[0]),a[1],-.2]);
        }
      }
      const sides=keep(new THREE.BufferGeometry());
      sides.setAttribute("position",new THREE.Float32BufferAttribute(sidePositions,3));
      sides.computeVertexNormals();
      const caps=new THREE.Mesh(sides,edgeMat);caps.castShadow=true;caps.receiveShadow=true;group.add(caps);
      let boxPart: keyof SidingSceneParts|undefined;
      const box=(x:number,y:number,z:number,w:number,h:number,d:number,mat:THREE.Material)=>{
        const mesh=new THREE.Mesh(keep(new THREE.BoxGeometry(w,h,d)),mat);
        if(boxPart)mesh.userData.sidingPart=boxPart;
        mesh.position.set(x,y,z);mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
      };
      if(wall.included) {
        boxPart="profiles";
        const trim=keep(new THREE.MeshStandardMaterial({color:getTrimColor(wall.input,"hProfile").hex,roughness:.65}));
        for(const seam of wall.seams) {
          const x=seam/1000;
          const localH=profileHeightAt(wall.profile,x/len);
          if(localH<=0 || x<=0 || x>=len)continue;
          // Split the profile at every opening it crosses, including doors at floor level.
          for(const [lo,hi] of sidingProfileSpans(x,localH,openings,.0325))
            box(x,(lo+hi)/2,.017,.065,hi-lo,.035,trim);
        }
        for(const [vertex,x] of [[(wall.index+1)%model.points.length,0],[wall.index,len]] as const) {
          const prev=(vertex+model.points.length-1)%model.points.length;
          const bothIncluded=model.walls[prev].included && model.walls[vertex].included;
          const kind=bothIncluded?sidingCornerTrim(model.points,vertex):"j";
          if(kind==="inner" || kind==="outer")continue; // Folded corners are built once below.
          const part="jProfile";
          const colorInput=bothIncluded?model.walls[vertex].input:wall.input;
          const corner=keep(new THREE.MeshStandardMaterial({color:getTrimColor(colorInput,part).hex,roughness:.65}));
          const width=Math.min(len*.16, .058);
          const height=profileHeightAt(wall.profile,x===0?0:1);
          box(x===0?width/2:len-width/2,height/2,.032,width,height,.045,corner);
        }
      }
      boxPart="openings";
      for(const o of openings) {
        const frame=keep(new THREE.MeshStandardMaterial({color:getTrimColor(wall.input,o.trim==="jamb"?"jamb":"jProfile").hex,roughness:.5}));
        const fw=.055, x=o.x, y=Math.max(.001,o.y), w=o.width,h=o.height;
        box(x+fw/2,y+h/2,.005,fw,h,.09,frame);
        box(x+w-fw/2,y+h/2,.005,fw,h,.09,frame);
        box(x+w/2,y+h-fw/2,.005,w,fw,.09,frame);
        if(o.kind==="window") {
          box(x+w/2,y+fw/2,.005,w,fw,.09,frame);
          const pane=new THREE.Mesh(keep(new THREE.PlaneGeometry(Math.max(.01,w-2*fw),Math.max(.01,h-2*fw))),glass);
          pane.position.set(x+w/2,y+h/2,-.08);pane.userData.sidingPart="openings";group.add(pane);
        } else {
          const door=keep(new THREE.MeshStandardMaterial({color:"#785641",roughness:.7}));
          const doorZ=o.trim==="j" ? .006 : -.10;
          box(x+w/2,y+(h-fw)/2,doorZ,Math.max(.01,w-2*fw),Math.max(.01,h-fw),.045,door);
          if(o.trim==="jamb") {
            // Close the edges at the recessed door plane, inside the reveal.
            box(x+fw/2,y+h/2,doorZ,fw,h,.06,frame);
            box(x+w-fw/2,y+h/2,doorZ,fw,h,.06,frame);
            box(x+w/2,y+h-fw/2,doorZ,w,fw,.06,frame);
          }
          // Colour the full jamb depth, ending flush at the interior wall.
          const revealVertices:number[]=[];
          const revealQuad=(a:number[],b:number[],c:number[],d:number[])=>revealVertices.push(...a,...b,...c,...a,...c,...d);
          for(const [a,b] of [
            [[x,y],[x,y+h]],[[x+w,y+h],[x+w,y]],[[x,y+h],[x+w,y+h]]
          ]) revealQuad([a[0],a[1],0],[b[0],b[1],0],[b[0],b[1],-.2],[a[0],a[1],-.2]);
          const revealGeom=keep(new THREE.BufferGeometry());
          revealGeom.setAttribute("position",new THREE.Float32BufferAttribute(revealVertices,3));
          revealGeom.computeVertexNormals();
          frame.side=THREE.DoubleSide;
          const reveal=new THREE.Mesh(revealGeom,frame);
          reveal.receiveShadow=true;reveal.userData.sidingPart="openings";group.add(reveal);
          if(o.trim==="jamb") {
            const finish=keep(new THREE.MeshStandardMaterial({color:getTrimColor(wall.input,"finish").hex,roughness:.6}));
            box(x-.012,y+h/2,.016,.024,h,.035,finish);
            box(x+w+.012,y+h/2,.016,.024,h,.035,finish);
            box(x+w/2,y+h+.012,.016,w+.048,.024,.035,finish);
          }
          const hardware=keep(new THREE.MeshStandardMaterial({color:"#a69b83",metalness:.65,roughness:.3}));
          box(x+w-fw*2,y+Math.min(1.05,h*.5),doorZ+.03,.12,.025,.04,hardware);
          box(x+w-fw*2,y+Math.min(1.05,h*.5),doorZ-.03,.12,.025,.04,hardware);
        }
      }
      if(wall.index===selected && wall.included) {
        boxPart=undefined;
        const accent=keep(new THREE.MeshStandardMaterial({color:"#ffcb05",roughness:.65}));
        box(len/2,.012,.035,len,.024,.05,accent);
      }
    }
    // Continuous 95 mm walnut skirting, mitred at the inner contour and cut at doors.
    const inside=model.inner;
    const lip=innerContour(inside,i=>outwardEdgeNormal(inside,i),.012);
    const skirting:number[]=[];
    const quadTrim=(a:number[],b:number[],c:number[],d:number[])=>skirting.push(...a,...b,...c,...a,...c,...d);
    for(let i=0;i<inside.length;i++) {
      const j=(i+1)%inside.length, wall=model.walls[i];
      const length=Math.hypot(model.points[j].x-model.points[i].x,model.points[j].y-model.points[i].y)||1;
      // Project both mitred edges onto the original facade axis. Interpolating
      // door fractions along the shorter inner edge shifts the cut sideways.
      const origin=model.points[j],end=model.points[i];
      const ux=(end.x-origin.x)/length,uz=(end.y-origin.y)/length;
      const project=(p:RoomPoint)=>(p.x-origin.x)*ux+(p.y-origin.y)*uz;
      const from=Math.min(project(inside[i]),project(inside[j]));
      const to=Math.max(project(inside[i]),project(inside[j]));
      const cuts=wall.input.openings.filter(o=>o.kind==="door" && o.y<.095)
        .map(o=>[Math.max(from,o.x),Math.min(to,o.x+o.width)])
        .filter(([a,b])=>b>a);
      const distances=[from,to,...cuts.flat()].sort((a,b)=>a-b);
      const at=(poly:RoomPoint[],s:number,h:number)=>{
        const a=poly[j],b=poly[i],pa=project(a),pb=project(b);
        const t=Math.max(0,Math.min(1,(s-pa)/(pb-pa || 1)));
        // Keep the mitred endpoints shared with the adjacent wall.
        const p=s===from?a:s===to?b:{x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
        return [p.x,h,p.y];
      };
      for(let k=1;k<distances.length;k++) {
        const a=distances[k-1],b=distances[k],mid=(a+b)/2;
        if(b-a<.00001 || cuts.some(([l,r])=>mid>l&&mid<r))continue;
        quadTrim(at(lip,a,0),at(lip,b,0),at(lip,b,.095),at(lip,a,.095));
        quadTrim(at(inside,a,.095),at(inside,b,.095),at(lip,b,.095),at(lip,a,.095));
      }
    }
    const trimGeometry=keep(new THREE.BufferGeometry());
    trimGeometry.setAttribute("position",new THREE.Float32BufferAttribute(skirting,3));
    trimGeometry.computeVertexNormals();
    const skirtingMesh=new THREE.Mesh(trimGeometry,keep(new THREE.MeshStandardMaterial({
      color:"#593f2a",roughness:.85,side:THREE.DoubleSide
    })));
    skirtingMesh.castShadow=true;skirtingMesh.receiveShadow=true;skirtingMesh.userData.sidingPart="profiles";root.add(skirtingMesh);
    // A continuous folded outer profile, with two wings meeting at one ridge.
    for(let i=0;i<model.points.length;i++) {
      const n=model.points.length,prev=(i+n-1)%n,next=(i+1)%n;
      if(!model.walls[prev].included || !model.walls[i].included || sidingCornerTrim(model.points,i)!=="outer")continue;
      const p=model.points[i],a=model.points[prev],b=model.points[next];
      const n1=outwardEdgeNormal(model.points,prev),n2=outwardEdgeNormal(model.points,i);
      const h1=profileHeightAt(model.walls[prev].profile,0),h2=profileHeightAt(model.walls[i].profile,1);
      const depth=.034, width=.049;
      const denom=Math.max(.15,1+n1.x*n2.x+n1.y*n2.y);
      const ridge={x:p.x+depth*(n1.x+n2.x)/denom,y:p.y+depth*(n1.y+n2.y)/denom};
      const verts:number[]=[];
      const quad=(a:number[],b:number[],c:number[],d:number[])=>verts.push(...a,...b,...c,...a,...c,...d);
      for(const [q,normal,h] of [[a,n1,h1],[b,n2,h2]] as const) {
        const d=Math.hypot(q.x-p.x,q.y-p.y)||1,w=Math.min(width,d*.16);
        const end={x:p.x+(q.x-p.x)*w/d+normal.x*depth,y:p.y+(q.y-p.y)*w/d+normal.y*depth};
        quad([end.x,0,end.y],[ridge.x,0,ridge.y],[ridge.x,h,ridge.y],[end.x,h,end.y]);
        quad([end.x,h,end.y],[ridge.x,h,ridge.y],[p.x,h,p.y],[p.x+(q.x-p.x)*w/d,h,p.y+(q.y-p.y)*w/d]);
      }
      const g=keep(new THREE.BufferGeometry());
      g.setAttribute("position",new THREE.Float32BufferAttribute(verts,3));g.computeVertexNormals();
      const mat=keep(new THREE.MeshStandardMaterial({color:getTrimColor(model.walls[i].input,"outerCorner").hex,roughness:.65,side:THREE.DoubleSide}));
      const mesh=new THREE.Mesh(g,mat);mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.sidingPart="profiles";root.add(mesh);
    }
    // A single folded profile closes each re-entrant facade corner.
    for(let i=0;i<model.points.length;i++) {
      const n=model.points.length,prev=(i+n-1)%n,next=(i+1)%n;
      if(!model.walls[prev].included || !model.walls[i].included || sidingCornerTrim(model.points,i)!=="inner")continue;
      const p=model.points[i],a=model.points[prev],b=model.points[next];
      const n1=outwardEdgeNormal(model.points,prev),n2=outwardEdgeNormal(model.points,i);
      const h1=profileHeightAt(model.walls[prev].profile,0);
      const h2=profileHeightAt(model.walls[i].profile,1);
      const height=Math.min(h1,h2),depth=.036;
      const denom=Math.max(.15,1+n1.x*n2.x+n1.y*n2.y);
      const m={x:p.x+depth*(n1.x+n2.x)/denom,y:p.y+depth*(n1.y+n2.y)/denom};
      const arm=(q:RoomPoint,normal:RoomPoint)=>{
        const d=Math.hypot(q.x-p.x,q.y-p.y)||1;
        const w=Math.min(.058,d*.16);
        return {x:p.x+(q.x-p.x)*w/d+normal.x*depth,y:p.y+(q.y-p.y)*w/d+normal.y*depth};
      };
      const ends=[arm(a,n1),arm(b,n2)];
      const vertices:number[]=[];
      for(const end of ends) {
        const lo=[end.x,0,end.y],hi=[end.x,height,end.y],ml=[m.x,0,m.y],mh=[m.x,height,m.y];
        vertices.push(...lo,...ml,...mh,...lo,...mh,...hi);
      }
      const g=keep(new THREE.BufferGeometry());
      g.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));g.computeVertexNormals();
      const mat=keep(new THREE.MeshStandardMaterial({color:getTrimColor(model.walls[i].input,"innerCorner").hex,roughness:.65,side:THREE.DoubleSide}));
      const mesh=new THREE.Mesh(g,mat);mesh.castShadow=true;mesh.receiveShadow=true;mesh.userData.sidingPart="profiles";root.add(mesh);
    }
    e.updateParts=()=>root.traverse(object=>{
      const part=object.userData.sidingPart as keyof SidingSceneParts|undefined;
      if(!part)return;
      if(object.userData.baseMaterial && object instanceof THREE.Mesh)
        object.material=partsRef.current[part]?object.userData.detailMaterial:object.userData.baseMaterial;
      else object.visible=partsRef.current[part];
    });
    e.updateParts();e.draw();
    return ()=>{
      e.root.remove(root);e.updateParts=undefined;
      for(const r of resources)r.dispose();
      if(sun)e.renderer.shadowMap.needsUpdate=true;
    };
  },[model,selected]);

  useEffect(()=>{engine.current?.draw();},[yaw,elevation,viewBox]);
  useEffect(()=>{engine.current?.updateParts?.();engine.current?.draw();},[parts]);
  return <div ref={host} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true"/>;
}
