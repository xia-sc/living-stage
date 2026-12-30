// M3-10 环境音：完全本地 WebAudio 合成的氛围声（海雾风 / 夜雨 / 钟楼低鸣）；无外链资源、默认不自动播放、可一键停止。
import { isAmbientPreset } from "./atmosphere.ts";
export interface AmbientHandle { stop: () => void; preset: string }

function makeNoiseBuffer(ctx: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.2; }
    else data[i] = white;
  }
  return buf;
}

/** 启动一个内置环境音；需要由用户手势触发（默认不自动播放）。不支持 / 失败返回 null。 */
export function startAmbient(preset: string): AmbientHandle | null {
  if (typeof window === "undefined" || !isAmbientPreset(preset)) return null;
  const AC = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  let ctx: AudioContext;
  try { ctx = new AC(); } catch { return null; }
  try {
    const master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
    const sources: AudioScheduledSourceNode[] = [];
    const loopNoise = (brown: boolean, filters: { type: BiquadFilterType; freq: number; q?: number }[], gain: number) => {
      const src = ctx.createBufferSource(); src.buffer = makeNoiseBuffer(ctx, 2.5, brown); src.loop = true;
      let node: AudioNode = src;
      for (const f of filters) { const bq = ctx.createBiquadFilter(); bq.type = f.type; bq.frequency.value = f.freq; if (f.q !== undefined) bq.Q.value = f.q; node.connect(bq); node = bq; }
      const g = ctx.createGain(); g.gain.value = gain; node.connect(g).connect(master);
      src.start(); sources.push(src);
    };
    if (preset === "fog") {
      loopNoise(true, [{ type: "lowpass", freq: 380, q: 0.7 }], 0.16);
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.08; const lfoGain = ctx.createGain(); lfoGain.gain.value = 140;
      lfo.connect(lfoGain);
      const last = sources[sources.length - 1] as AudioBufferSourceNode | undefined;
      void last;
      lfo.start(); sources.push(lfo);
      // 轻微缓慢的风压变化：用一个低频振荡调制母增益（很小）
      const g2 = ctx.createGain(); g2.gain.value = 0.03; const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.05; lfo2.connect(g2).connect(master.gain); lfo2.start(); sources.push(lfo2);
    } else if (preset === "rain") {
      loopNoise(false, [{ type: "highpass", freq: 900, q: 0.5 }, { type: "lowpass", freq: 6500, q: 0.6 }], 0.08);
    } else if (preset === "drone") {
      for (const [freq, vol] of [[55, 0.08], [82.5, 0.045], [110, 0.03]] as const) {
        const osc = ctx.createOscillator(); osc.type = "sine"; osc.frequency.value = freq; const g = ctx.createGain(); g.gain.value = vol; osc.connect(g).connect(master); osc.start(); sources.push(osc);
      }
      loopNoise(true, [{ type: "lowpass", freq: 180, q: 0.6 }], 0.07);
    }
    const vol = preset === "rain" ? 0.08 : preset === "drone" ? 0.085 : 0.13;
    master.gain.setValueAtTime(0, ctx.currentTime);
    master.gain.linearRampToValueAtTime(vol, ctx.currentTime + 0.8);
    void ctx.resume().catch(() => { /* 浏览器阻止自动播放时保持静音，不抛错 */ });
    let stopped = false;
    return {
      preset,
      stop: () => {
        if (stopped) return; stopped = true;
        try { master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setTargetAtTime(0, ctx.currentTime, 0.06); } catch { /* ignore */ }
        setTimeout(() => { for (const s of sources) { try { s.stop(); } catch { /* ignore */ } } void ctx.close().catch(() => { /* ignore */ }); }, 280);
      },
    };
  } catch {
    try { void ctx.close().catch(() => { /* ignore */ }); } catch { /* ignore */ }
    return null;
  }
}
