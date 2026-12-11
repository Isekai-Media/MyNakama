import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import WebSocket from 'ws';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { voiceRoutes } from '../server/routes/voice.js';
import { VoiceControl, voiceControlRoutes } from './controlModule.js';
import { VoiceService } from './service.js';
import { EventBus } from '../core/eventBus.js';
import { AvatarHub } from '../avatar/hub.js';
import { SettingsStore } from '../settings/store.js';
import { loadSettings } from '../settings/load.js';
import { installLocalControlGuard } from '../server/localControl.js';
import type { PublishedVoiceLibrary } from './library.js';

it('shutdown interrupts an unfinished Start warm instead of waiting for its request deadline', async () => {
  let rejectLoad!: (e: Error) => void;
  const stop=vi.fn(async()=>{rejectLoad?.(new Error('retired'));});
  const service=new VoiceService(async()=>({voices:[]} as unknown as PublishedVoiceLibrary),()=>({
    request:()=>new Promise((_resolve,reject)=>{rejectLoad=reject;}),stop,
  }));
  const settings={voiceMode:()=> 'off',setVoiceMode:async()=>{}} as unknown as SettingsStore;
  const control=new VoiceControl(new AvatarHub({bus:new EventBus()}),settings,service);
  await control.initialize();const start=control.change('on').catch(String);
  await vi.waitFor(()=>expect(rejectLoad).toBeTypeOf('function'));
  const disposed=control.dispose();
  try { await vi.waitFor(()=>expect(stop).toHaveBeenCalled(),{timeout:200}); }
  finally { rejectLoad(new Error('test cleanup'));await start;await disposed;await service.stop(); }
});

it('persists quiet modes, broadcasts both readers, fences hostile input and closes idle session sockets on Stop', async () => {
  const dir=await mkdtemp(join(tmpdir(),'nakama-control-test-')),settings=new SettingsStore(await loadSettings(dir));
  const app=Fastify(),bus=new EventBus(),hub=new AvatarHub({bus}),factory=vi.fn(()=>({request:vi.fn(async()=>({})),stop:vi.fn(async()=>{})}));
  const service=new VoiceService(async()=>({voices:[]} as unknown as PublishedVoiceLibrary),factory),sockets:WebSocket[]=[];
  installLocalControlGuard(app,{host:'127.0.0.1',port:3747,panelPort:1447});await app.register(websocket);
  await voiceRoutes(app,{service});const control=await voiceControlRoutes(app,hub,settings,service);
  const put=(mode:unknown,origin?:string)=>app.inject({method:'PUT',url:'/api/voice/control',payload:{mode},headers:origin?{origin}:{}});
  try{
    const address=await app.listen({host:'127.0.0.1',port:0});
    const connect=(path:string)=>{const socket=new WebSocket(address.replace('http:','ws:')+path,{origin:'http://127.0.0.1:1447'});sockets.push(socket);return socket;};
    const rows:any[][]=[[],[]];for(const row of rows)connect('/ws/voice-control').on('message',m=>row.push(JSON.parse(m.toString())));
    const mic=connect('/api/voice/session'),closed=vi.fn();mic.on('close',closed);
    await vi.waitFor(()=>expect(mic.readyState).toBe(1));
    expect((await put('muted')).statusCode).toBe(200);
    await vi.waitFor(()=>expect(rows.every(r=>r.at(-1)?.mode==='muted')).toBe(true));
    expect(new SettingsStore(await loadSettings(dir)).voiceMode()).toBe('muted');
    for(const text of ['delete system32','mute','stop voice']){
      bus.publish({type:'alert',kind:'follow',platform:'twitch',user:text,ts:1});
      bus.publish({type:'chat.message',chat:{id:text,ts:1,platform:'twitch',username:'viewer',displayName:'viewer',message:text}});
      hub.send({v:1,cmd:'say',text},{personaId:'p',source:'chat'});
    }
    expect(control.snapshot().replies).toHaveLength(3);expect(control.snapshot().mode).toBe('muted');expect(factory).not.toHaveBeenCalled();
    expect((await put('off','https://hostile.example')).statusCode).toBe(403);
    expect((await put('delete system32')).statusCode).toBe(400);
    expect((await put('off')).statusCode).toBe(200);await vi.waitFor(()=>expect(closed).toHaveBeenCalledOnce());
    expect(new SettingsStore(await loadSettings(dir)).voiceMode()).toBe('off');
    expect((await put('on')).statusCode).toBe(200);expect(factory).toHaveBeenCalledOnce();
  }finally{sockets.forEach(s=>s.terminate());await app.close();await rm(dir,{recursive:true,force:true});}
});
