// 探针：验证虎牙 CDN 对高码率 ratio 的处理（登录与否、档位表内外）。
// 用法：bun scripts/ratio-probe.ts [房间号，默认 485503]
// 会读取 FLV 头部 onMetaData 里的 videodatarate / 分辨率，判断 CDN 是否真的下发了对应档。

import { md5 } from '../src/lib/md5';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function metaOf(url: string, headers: Record<string, string>) {
  const r = await fetch(url, { headers });
  if (!r.ok) {
    if (r.body) await r.body.cancel();
    return { status: r.status, rate: null as number | null, fps: null as number | null, res: '?' };
  }
  const reader = r.body.getReader();
  let buf = new Uint8Array(0);
  for (let i = 0; i < 25; i++) {
    const c = await reader.read();
    if (c.done) break;
    const nb = new Uint8Array(buf.length + c.value.length);
    nb.set(buf);
    nb.set(c.value, buf.length);
    buf = nb;
    if (buf.length > 400000) break;
  }
  await reader.cancel();
  const ascii = Buffer.from(buf.slice(0, Math.min(buf.length, 300000))).toString('latin1');
  function val(name: string): number | null {
    const i = ascii.indexOf(name);
    if (i < 0) return null;
    const off = i + name.length + 1; // AMF0: key 后跟 1 字节标记 + 8 字节大端 double
    if (off + 8 > buf.byteLength) return null;
    const dv = new DataView(buf.buffer, buf.byteOffset + off, 8);
    return dv.getFloat64(0);
  }
  const w = val('width'), h = val('height');
  return {
    status: r.status,
    rate: val('videodatarate'),
    fps: val('framerate'),
    res: w && h ? `${w}x${h}` : '?',
  };
}

async function probeRoom(room: string, cookie?: string) {
  const res = await fetch(`https://www.huya.com/${room}`, {
    headers: { 'user-agent': UA, ...(cookie ? { cookie } : {}) },
  });
  const html = await res.text();
  const antiMatch = /"sFlvAntiCode":"([^"]+)"/.exec(html);
  const nameMatch = /"sStreamName":"([^"]+)"/.exec(html);
  if (!antiMatch || !nameMatch) {
    console.log(`房间 ${room}: 取不到流数据（未开播或不存在）`);
    return;
  }
  const name = nameMatch[1];
  const base = /"sFlvUrl":"([^"]+)"/.exec(html)![1].replace(/^http:/, 'https:');
  const p = new URLSearchParams(antiMatch[1]);
  const fm = p.get('fm') ?? '', wsTime = p.get('wsTime') ?? '', ctype = p.get('ctype') ?? '', fs = p.get('fs') ?? '';
  const prefix = atob(fm).split('_')[0];
  const vm = /"vMultiStreamInfo":(\[.*?\])/.exec(html);
  console.log(`房间 ${room} 档位表: ${vm ? vm[1].match(/"sDisplayName":"([^"]+)"/g)?.join(' ') : '(无)'}`);

  function build(ratio: number) {
    const uid = 12340000 + Math.floor(Math.random() * 10000);
    const seqid = uid + Date.now();
    const hash = md5(`${seqid}|${ctype}|100`);
    const wsSecret = md5(`${prefix}_${uid}_${name}_${hash}_${wsTime}`);
    const q = new URLSearchParams({
      wsSecret, wsTime, seqid: String(seqid), ctype, ver: '1', fs, t: '100', fm,
      u: String(uid), ratio: String(ratio),
    });
    return `${base}/${name}.flv?${q}`;
  }

  const headers: Record<string, string> = {
    'user-agent': UA,
    referer: 'https://www.huya.com/',
    ...(cookie ? { cookie } : {}),
  };
  console.log(`== 房间 ${room}（${cookie ? '带登录 Cookie' : '无登录'}）==`);
  for (const ratio of [0, 2000, 4000, 8000, 10000, 20000, 50000]) {
    const m = await metaOf(build(ratio), headers);
    console.log(
      `ratio=${String(ratio).padEnd(5)} -> HTTP ${m.status} ${m.res} 码率=${m.rate ?? '-'} fps=${m.fps ?? '-'}`,
    );
  }
}

const room = process.argv[2] ?? '485503';
const cookie = process.argv[3]; // 可选：从浏览器复制的 Cookie 字符串
await probeRoom(room, cookie);
