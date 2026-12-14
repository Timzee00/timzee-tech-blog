const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync("assets/js/live-spaces.mjs","utf8");
const start=source.indexOf("async function connectJoinedRoom(");
const end=source.indexOf("function stopPolling(){",start);
assert.ok(start>=0&&end>start);
const fragment=source.slice(start,end);
async function runJoin(shouldFail,audioConfigured=true){
 const state={roomId:"room",role:"listener",joined:false,joining:false,livekit:null,audioConfigured};
 const messages=[],audio=[];
 const deps={state,authRequired:()=>true,
  success:v=>v.data,supabase:{rpc:async()=>({data:"listener",error:null})},
  refreshRoom:async()=>{},startPolling:()=>{},alertStatus:(message,tone)=>messages.push({message,tone}),
  startAudio:async()=>{if(shouldFail)throw Error("Audio offline")},
  audioStatus:s=>audio.push(s),configureControls:()=>{}};
 const code="(function(d){const {state,authRequired,success,supabase,refreshRoom,startPolling,alertStatus,startAudio,audioStatus,configureControls}=d;"+
   fragment+";return join;})";
 const join=vm.runInNewContext(code,{Error},{timeout:1500})(deps);
 await join();
 return {state,messages,audio};
}
test("audio success reported only after it connects",async()=>{
 const ok=await runJoin(false);
 assert.equal(ok.state.joined,true);
 assert.equal(ok.messages.at(-1).tone,"success");
});
test("failed audio keeps room membership but explicitly warns",async()=>{
 const failed=await runJoin(true);
 assert.equal(failed.state.joined,true);
 assert.equal(failed.messages.at(-1).tone,"error");
 assert.match(failed.messages.at(-1).message,/audio did not connect/);
 assert.match(failed.audio.at(-1),/Audio offline/);
});
test("Space membership is not falsely confirmed without audio configuration",async()=>{
 const room=await runJoin(false,false);
 assert.equal(room.state.joined,false);
 assert.equal(room.messages.at(-1).tone,"error");
 assert.match(room.messages.at(-1).message,/audio isn't available/i);
});
test("reconnect checks heartbeat and renews server-granted speaking role",()=>{
 assert.match(source,/if\(heartbeat\.error\|\|!heartbeat\.data\)/);
 assert.match(source,/state\.role=success\(await supabase\.rpc\("spaces_join"/);
 assert.match(source,/if\(state\.livekit!==livekit\)return/);
});

test("intentional audio Leave cannot cause a false provider-disconnect warning",()=>{
 assert.match(source,/const existing=state\.livekit;state\.livekit=null/);
 assert.match(source,/existing\.disconnect\(\)/);
 assert.match(source,/if\(state\.livekit!==livekit\)return/);
});
test("ended rooms retain a working host path to confirm audio shutdown",()=>{
 assert.match(source,/const wasScheduled=state\.room\.status==="scheduled"/);
 assert.match(source,/if\(!wasScheduled\)\{/);
 assert.match(source,/await providerControl\("end"\)/);
 assert.match(source,/Room and audio shutdown confirmed/);
 assert.match(source,/state\.room\.status!=="ended"/);
});

test("Ask to speak requests microphone permission during the explicit click before the server request",async()=>{
 const begin=source.indexOf("async function requestMic(){"),end=source.indexOf("async function refreshSpeaking(){",begin);
 assert.ok(begin>=0&&end>begin);const fragment=source.slice(begin,end);
 async function run(permissionGranted){
  const calls=[],state={joined:true,roomId:"room",role:"listener",micConsentGranted:false,micPermissionError:permissionGranted?"":"Mic permission blocked"};
  const deps={state,prepareMicrophone:async()=>{calls.push("permission");state.micConsentGranted=permissionGranted;return permissionGranted},
   success:value=>value.data,supabase:{rpc:async name=>{calls.push(name);return {data:true,error:null}}},
   alertStatus:(message,tone)=>calls.push({message,tone}),audioStatus:message=>calls.push({audio:message})};
  const fn=vm.runInNewContext("(function(d){const {state,prepareMicrophone,success,supabase,alertStatus,audioStatus}=d;"+fragment+";return requestMic;})",{}, {timeout:1500})(deps);
  await fn();return {calls,state};
 }
 const allowed=await run(true);
 assert.deepEqual(allowed.calls.slice(0,2),["permission","spaces_request_speaker"]);
 assert.equal(allowed.state.micConsentGranted,true);
 const denied=await run(false);
 assert.deepEqual(denied.calls.slice(0,2),["permission","spaces_request_speaker"]);
 assert.equal(denied.state.micConsentGranted,false);
 assert.ok(denied.calls.some(item=>item?.tone==="error"&&/permission/i.test(item.message)));
});
test("approved listener only turns on mic automatically after explicit microphone consent",async()=>{
 const begin=source.indexOf("async function refreshSpeaking(){"),end=source.indexOf("async function loadRequests(){",begin);
 assert.ok(begin>=0&&end>begin);const fragment=source.slice(begin,end);
 async function run(consent){
  const calls=[],state={joined:true,roomId:"room",role:"listener",desiredMic:false,micConsentGranted:consent};
  const deps={state,supabase:{rpc:async name=>({data:name==="spaces_join"?"speaker":true,error:null})},
   success:value=>{if(value.error)throw value.error;return value.data},
   leave:async()=>{state.joined=false;state.desiredMic=false},
   connectJoinedRoom:async options=>{calls.push(options);return true},startPolling:()=>{},alertStatus:()=>{},audioStatus:()=>{}};
  const fn=vm.runInNewContext("(function(d){const {state,supabase,success,leave,connectJoinedRoom,startPolling,alertStatus,audioStatus}=d;"+fragment+";return refreshSpeaking;})",{}, {timeout:1500})(deps);
  await fn();return calls[0];
 }
 assert.deepEqual(JSON.parse(JSON.stringify(await run(true))),{enableMic:true});
 assert.deepEqual(JSON.parse(JSON.stringify(await run(false))),{enableMic:false});
});
