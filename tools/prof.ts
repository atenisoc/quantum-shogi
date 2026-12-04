import { Position } from "../src/engine/rules";
import { marginals, attackMaps } from "../src/engine/eval";
const p = Position.initial();
const ms:number[]=[];
function rate(name:string, f:()=>void){let t0=Date.now(),n=0;while(Date.now()-t0<500){f();n++;}console.log(name,Math.round(n*2),"/s");}
rate("marginals", ()=>marginals(p,6));
rate("attackMaps", ()=>attackMaps(p));
rate("generate", ()=>p.generate(ms));
p.generate(ms); const m=ms[5];
rate("make/unmake", ()=>{p.make(m);p.unmake();});
rate("make/unmake(all moves)", ()=>{for(const x of ms){p.make(x);p.unmake();}});
rate("marginals iters0", ()=>marginals(p,0));
const f=new Float32Array(320), g=new Float32Array(320);
rate("subarray set x2", ()=>{f.set(g.subarray(0,160),0);f.set(g.subarray(160,320),160);});
