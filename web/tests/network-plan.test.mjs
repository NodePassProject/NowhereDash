import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import ts from "typescript";
const {outputText}=ts.transpileModule(readFileSync(new URL("../src/lib/network-plan.ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
const {validatePlan,serializePlan}=await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
function plan(){return {version:1,id:"test",name:"one to many",nodes:[{id:"p",position:{x:0,y:0},data:{role:"portal",endpointId:"1",title:"Entry",host:"entry.example.com",port:"2000",carrier:"udp"}},{id:"a",position:{x:200,y:0},data:{role:"egress",endpointId:"2",title:"Exit A"}},{id:"b",position:{x:200,y:200},data:{role:"egress",endpointId:"3",title:"Exit B"}}],edges:[{id:"pa",source:"p",target:"a"},{id:"pb",source:"p",target:"b"}]};}
test("one Portal to two Egress nodes compiles without graph errors",()=>assert.deepEqual(validatePlan(plan(),["1","2","3"]),[]));
test("orphan exits, missing servers, reverse links and duplicates are rejected",()=>{
 for(const change of [p=>p.edges.pop(),p=>p.edges.push({...p.edges[0],id:"dup"}),p=>p.edges[0]={id:"bad",source:"a",target:"p"},p=>p.nodes[0].data.endpointId="missing",p=>p.nodes[0].data.host="*",p=>p.nodes[0].data.port="65536"]){const p=plan();change(p);assert.ok(validatePlan(p,["1","2","3"]).length);}
});
test("drafts never store injected credentials, private keys, or React Flow internals",()=>{
 const p=plan();Object.assign(p.nodes[0].data,{sharedKey:"SECRET",privateKey:"PEM",apiKey:"TOKEN",pin:"PIN",portalId:"12"});p.nodes[0].selected=true;
 const raw=serializePlan(p);for(const value of ["SECRET","PEM","TOKEN","PIN","selected"])assert.equal(raw.includes(value),false);
 assert.equal(JSON.parse(raw).nodes[0].data.portalId,"12");
});
