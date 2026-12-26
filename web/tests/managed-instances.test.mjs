import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import ts from "typescript";
let source=readFileSync(new URL("../src/lib/managed-instances.ts",import.meta.url),"utf8").replace(/import \{ apiFetch \} from "@\/lib\/api-client";/,'const apiFetch = async () => { throw new Error("not mocked"); };');
const {outputText}=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}});
const {egressDisplay,instanceActionPath,exportEgressURL}=await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
test("Egress row IDs are scoped by endpoint and always use Egress action paths",()=>{
 const a=egressDisplay({id:"same",name:"Exit",status:"running",restart:true},{id:1,name:"a"});
 const b=egressDisplay({id:"same",name:"Exit",status:"running",restart:true},{id:2,name:"b"});
 assert.notEqual(a.id,b.id);assert.equal(a.role,"egress");assert.equal(a.type,"egress");assert.equal(instanceActionPath(a,true),"/api/egresses/same/action?endpointId=1");assert.equal(instanceActionPath({id:4}),"/api/tunnels/4");
});
test("Egress exports retain their scheme, IPv6 and trust settings",()=>{
 const raw=exportEgressURL({portalHost:"2001:db8::1",portalPort:"2000",carrier:"tcp",family:"6",sharedKey:"abc",morph:"0",grade:"core",cipher:"aes",pin:"f".repeat(64),sni:"example.com",dial:"auto",dial4:"",dial6:"",rate:0,etar:0});
 const u=new URL(raw);assert.equal(u.protocol,"egress:");assert.equal(u.pathname,"/tcp6:2000");assert.equal(u.searchParams.get("pin"),"f".repeat(64));assert.equal(u.searchParams.has("cipher"),false);
});
