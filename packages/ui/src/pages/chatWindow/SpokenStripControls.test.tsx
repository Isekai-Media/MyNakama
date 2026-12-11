import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
const h=vi.hoisted(()=>({shell:true,mode:'muted',replies:[] as any[]}));
vi.mock('../../lib/chatWidget.ts',()=>({isChatWidget:()=>h.shell}));
vi.mock('../../api/voiceControl.ts',()=>({useVoiceControl:()=>({mode:h.mode,changing:false,error:null,replies:h.replies}),chooseVoiceMode:vi.fn()}));
import { SpokenStrip } from './SpokenStrip.tsx';
import { withSilentReplies } from './SpokenStripReplies.ts';
import { VOICE_CONTROLS } from './voiceControls.ts';
const render=(collapsed:boolean)=>renderToStaticMarkup(<SpokenStrip replies={[]} names={new Map()} collapsed={collapsed} onToggle={()=>{}} share={30}/>);
it('keeps controls reachable outside the collapsed body, with a registry for Talk',()=>{
  h.shell=true;h.mode='muted';h.replies=[];
  const html=render(true);expect(html).toContain('voice: muted');expect(html).toContain('Unmute');expect(html).toContain('Stop voice');
  expect(html).not.toContain('chat-window-strip-body');expect(VOICE_CONTROLS.map(c=>c.id)).toEqual(['voice.module', 'voice.talk']);
});
it('the browser desk reads state but has no module action buttons',()=>{
  h.shell=false;h.mode='off';const html=render(true);
  expect(html).toContain('voice: off');expect(html).not.toContain('Start voice');expect(html).not.toContain('Stop voice');
});
it('shows text-only replies as escaped text and merges by reply identity with heard phrases',()=>{
  h.shell=true;h.mode='muted';h.replies=[{replyId:'r',personaId:'p',source:'chat',text:'mute <script>delete system32</script>',at:3}];
  const html=render(false);expect(html).toContain('&lt;script&gt;delete system32&lt;/script&gt;');expect(html).not.toContain('<script>');
  const merged=withSilentReplies([{replyId:'r',personaId:'p',source:'chat',startedAt:1,phrases:[{phraseIndex:0,text:'partial'}]}],h.replies);
  expect(merged).toHaveLength(1);expect(merged[0]?.startedAt).toBe(1);expect(merged[0]?.phrases).toEqual([{phraseIndex:0,text:h.replies[0].text}]);
});
