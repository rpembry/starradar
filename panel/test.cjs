// Run with node --test panel/test.cjs. No browser, network or personal shelf.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname,"bridge.js"),"utf8");
const origin = "https://desk.example.org", panel = "chrome-extension://example/panel.html";
const id = "a".repeat(64), rev = 4;
const note = "Preserve this fixture note";
const doc = {revision:rev,version:1,items:[{id, title:"Reading", note}],destinations:{other:"omitted"}};

function simulate({url=panel,site=origin,status=200,document=doc}={}) {
  const calls = [];
  let connect, send, disconnected = false, result, locks;
  const runtime = {
    id:"example", getURL:file=>"chrome-extension://example/"+file,
    getManifest:()=>({content_scripts:[{matches:[origin+"/"]}]}),
    onConnect:{addListener:fn=>connect=fn}
  };
  const port = {
    name:"desk",sender:{id:"example",url},disconnect:()=>disconnected=true,
    onDisconnect:{addListener(){}}, onMessage:{addListener:fn=>send=fn},
    postMessage:message=>result=JSON.parse(JSON.stringify(message))
  };
  const fetch = async (url,options) => {
    calls.push({url,...options});
    return Response.json(document,{status});
  };
  vm.runInNewContext(source, {
    chrome:{runtime},location:new URL(site),fetch,AbortSignal,
    BroadcastChannel:class { constructor() {locks=this;} close() {} },
    addEventListener(){},removeEventListener(){}
  });
  connect?.(port);
  return {calls,ask:async message=>{await send(message);return result;},
    ready:()=>!!send && !disconnected, lock:()=>locks.onmessage()};
}
test("only the configured top-level desk and packaged panel can connect",()=>{
  for (const site of [origin+"/story",origin+"?other",origin+":8443","https://other.example.org"])
    assert(!simulate({site}).ready());
  for (const url of [origin+"/","chrome-extension://example/other.html"])
    assert(!simulate({url}).ready());
  const a=simulate();
  assert(a.ready());
  a.lock();
  assert(!a.ready());
});
test("revision and filtered shelf travel exclusively over the desk origin",async()=>{
  const a=simulate();
  assert.deepEqual(await a.ask({op:"sync"}),{rev,items:[{id,title:"Reading"}]});
  assert.deepEqual(await a.ask({op:"sync",rev}),{rev});
  assert.deepEqual(a.calls.map(c=>c.url),[origin+"/api/v1/shelf",origin+"/api/v1/revision"]);
  for (const c of a.calls) {
    assert.equal(c.method,"GET");
    assert.equal(c.credentials,"same-origin");
    assert.equal(c.mode,"same-origin");
    assert.equal(c.redirect,"manual");
    assert.equal(c.cache,"no-store");
  }
});
test("Keep preserves notes without forwarding them or replacing a stale revision",async()=>{
  const a=simulate();
  const result=await a.ask({op:"keep",rev,id,note:"ignored"});
  assert.equal(a.calls.length,2);
  assert.equal(a.calls[1].url,origin+"/api/v1/keep");
  assert.deepEqual(JSON.parse(a.calls[1].body),{id,revision:rev,kept:true,note});
  assert(!Object.hasOwn(result.items[0],"note"));
  const b=simulate();
  assert.deepEqual(await b.ask({op:"keep",id,rev:rev-1}),{error:409});
  assert.equal(b.calls.length,1);
  assert.equal(b.calls[0].method,"GET");
});
test("Delete and Undo affect only the specified entry",async()=>{
  const a=simulate();
  for (const op of ["delete","undo"]) {
    await a.ask({op,rev,id,other:"ignored"});
    const last=a.calls.at(-1);
    assert.equal(last.url,origin+"/api/v1/delete");
    assert.equal(last.method,"POST");
    assert.deepEqual(JSON.parse(last.body),{id,revision:rev,deleted:op==="delete"});
  }
});
test("unsupported methods and malformed writes do not make requests",async()=>{
  const a=simulate();
  for (const message of [{op:"refresh",id,rev},{op:"fetch",id,rev,url:origin},{op:"keep",id,rev:-1},
    {op:"delete",id:"bad",rev},{op:"undo",id,rev:"1"}]) assert.deepEqual(await a.ask(message),{error:400});
  assert.equal(a.calls.length,0);
});
test("failed requests never forward bodies or retry automatically",async()=>{
  for (const status of [401,403,409,410,503]) {
    const a=simulate({status});
    assert.deepEqual(await a.ask({op:"delete",id,rev}),{error:status});
    assert.equal(a.calls.length,1);
  }
});
