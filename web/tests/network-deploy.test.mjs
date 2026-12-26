import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import ts from "typescript";
const {outputText}=ts.transpileModule(readFileSync(new URL("../src/lib/network-deploy.ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
const {deployNetworkPlan}=await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const makePlan=()=>({version:1,id:"plan-123456789",name:"mesh",nodes:[{id:"p",data:{role:"portal",endpointId:"1",host:"entry.example.com",port:"2000",carrier:"udp",title:"Entry"}},{id:"egress-A",data:{role:"egress",endpointId:"2",title:"Exit 2"}},{id:"egress-B",data:{role:"egress",endpointId:"3",title:"Exit 3"}}],edges:[]});
function fixture(){
 let created=0, exits=0, failOnce=false;
 const portals=[],rows=new Map(),events=[],calls=[];
 const api={
  portals:async()=>portals,
  service:p=>({tcpPort:p.tcpPort,udpPort:p.udpPort,tcpFamily:"any",udpFamily:"any"}),
  key:()=>"0123456789abcdef0123456789abcdef",
  node:(id,data)=>calls.push(["node",id,data]),event:(...args)=>events.push(args),
  request:async(path,init={})=>{
   calls.push([init.method||"GET",path]);const b=init.body?JSON.parse(init.body):null;
   if(path==="/api/tunnels"){created++;const p={...b,id:1,instanceId:"portal1"};portals.push(p);return {tunnel:p};}
   if(path.endsWith("/egress-outlet"))return {success:true};
   if(path.startsWith("/api/egresses?")){const id=Number(new URL("http://x"+path).searchParams.get("endpointId"));return {data:rows.get(id)||[]};}
   if(path==="/api/egresses"){
    exits++;const {endpointId,name,restart,...config}=b;const row={id:`exit${endpointId}`,name,restart,config};rows.set(endpointId,[row]);
    if(failOnce&&endpointId===3){failOnce=false;throw new Error("response lost after successful creation");}return {data:row};
   }
   throw new Error(`unexpected ${path}`);
  },
 };
 return {api,events,calls,portals,counts:()=>({created,exits}),loseSecondResponse:()=>{failOnce=true;}};
}
test("creates self-signed entry then pauses for trust; retry reuses entry and creates two exits",async()=>{
 const f=fixture(),plan=makePlan();let result=await deployNetworkPlan(plan,{pin:"",restart:true},f.api);
 assert.equal(result.awaitingFingerprint,true);assert.deepEqual(f.counts(),{created:1,exits:0});
 result=await deployNetworkPlan(plan,{pin:"a".repeat(64),restart:true},f.api);
 assert.equal(result.awaitingFingerprint,false);assert.deepEqual(f.counts(),{created:1,exits:2});
 assert.equal(f.events.filter(e=>e[0]==="exit").length,2);
});
test("lost successful POST response is recovered by stable name without creating duplicate resources",async()=>{
 const f=fixture(),plan=makePlan();f.loseSecondResponse();
 await assert.rejects(deployNetworkPlan(plan,{pin:"a".repeat(64),restart:true},f.api),/response lost/);
 assert.deepEqual(f.counts(),{created:1,exits:2});
 await deployNetworkPlan(plan,{pin:"a".repeat(64),restart:true},f.api);
 assert.deepEqual(f.counts(),{created:1,exits:2});assert.equal(f.events.filter(e=>e[0]==="reused").length,2);
});
test("invalid trust input cannot create even the entry",async()=>{
 const f=fixture();await assert.rejects(deployNetworkPlan(makePlan(),{pin:"invalid",restart:true},f.api));assert.deepEqual(f.counts(),{created:0,exits:0});
});
test("CA-signed existing Portal can deploy exits with normal CA validation",async()=>{
 const f=fixture(),plan=makePlan();plan.nodes[0].data.portalId="42";
 f.portals.push({id:42,endpointId:1,instanceId:"existing",name:"existing",tlsMode:"2",udpPort:"2000",sharedKey:"0123456789abcdef0123456789abcdef",morph:"0"});
 await deployNetworkPlan(plan,{pin:"",restart:true},f.api);assert.deepEqual(f.counts(),{created:0,exits:2});assert.ok(f.calls.some(c=>c[1]==="/api/tunnels/42/egress-outlet"));
});
