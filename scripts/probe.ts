// 端到端验证脚本：在 Bun 里直接跑两个平台的解析逻辑，确认取到的播放地址真的可拉。
// 用法：bun scripts/probe.ts [虎牙房间号] [B站房间号]
// 不传则自动从热门列表里挑第一个在播的房间。

import { md5 } from '../src/lib/md5';
import { huyaDetail, huyaStream, huyaPopular } from '../src/lib/huya';
import { biliDetail, biliStream } from '../src/lib/bili';

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`✗ ${msg}`);
    process.exit(1);
  }
  console.log(`✓ ${msg}`);
}

async function probeUrl(url: string, headers: Record<string, string>, name: string) {
  const res = await fetch(url, { headers });
  const type = res.headers.get('content-type') ?? '';
  assert(res.ok, `${name}: HTTP ${res.status} ${type}`);
  if (url.includes('.m3u8')) {
    const head = (await res.text()).slice(0, 200).replace(/\s+/g, ' ');
    console.log(`   预览: ${head}`);
    return;
  }
  // FLV 是无限实时流，不能 res.text()；持续拉流 5 秒确认不会提前 EOF 断流
  const reader = res.body?.getReader();
  if (!reader) return;
  const t0 = Date.now();
  let bytes = 0;
  let endedEarly = false;
  while (Date.now() - t0 < 5000) {
    const { done, value } = await reader.read();
    if (done) {
      endedEarly = true;
      break;
    }
    bytes += value.byteLength;
  }
  await reader.cancel();
  assert(!endedEarly, `${name}: FLV 在 ${((Date.now() - t0) / 1000).toFixed(2)}s 提前 EOF（仅收到 ${bytes}B，非实时流）`);
  console.log(`   实时流正常: 5s 内持续收到 ${(bytes / 1024).toFixed(0)} KiB`);
}

async function main() {
  // 1. MD5 测试向量（RFC 1321）
  assert(md5('') === 'd41d8cd98f00b204e9800998ecf8427e', 'md5("")');
  assert(md5('a') === '0cc175b9c0f1b6a831c399e269772661', 'md5("a")');
  assert(md5('abc') === '900150983cd24fb0d6963f7d28e17f72', 'md5("abc")');
  assert(md5('message digest') === 'f96b697d7cb7938d525a2f31aaf161d0', 'md5("message digest")');
  assert(
    md5('abcdefghijklmnopqrstuvwxyz') === 'c3fcd3d76192e4007dfb496cca67e13b',
    'md5(长串)',
  );

  // 2. 虎牙
  try {
    const room = process.argv[2] ?? (await huyaPopular())[0]?.roomId;
    if (!room) throw new Error('热门列表里没有房间');
    const detail = await huyaDetail(room);
    console.log(`虎牙房间 ${room}: ${detail.streamer}《${detail.title}》 live=${detail.live}`);
    console.log(`  清晰度: ${detail.qualities.map((q) => `${q.label}(${q.id})`).join(', ')}`);
    if (detail.live && detail.qualities.length) {
      for (const q of [detail.qualities[0], detail.qualities[detail.qualities.length - 1]].filter(Boolean)) {
        const s = await huyaStream(room, q.id);
        console.log(`  [${q.label}] ${s.url.slice(0, 110)}...`);
        await probeUrl(s.url, s.headers, `虎牙 ${q.label}`);
      }
    } else {
      console.log('  房间未开播，跳过取流');
    }
  } catch (e) {
    console.error(`✗ 虎牙: ${e}`);
  }

  // 3. B站
  try {
    const room = process.argv[3] ?? '';
    if (!room) throw new Error('请传 B站房间号：bun scripts/probe.ts [虎牙房间] [B站房间]');
    const detail = await biliDetail(room);
    console.log(`B站房间 ${room}: ${detail.streamer}《${detail.title}》 live=${detail.live}`);
    console.log(`  清晰度: ${detail.qualities.map((q) => `${q.label}(${q.id})`).join(', ')}`);
    if (detail.live && detail.qualities.length) {
      const s = await biliStream(room, detail.qualities[0].id);
      console.log(`  [${detail.qualities[0].label}] ${s.url.slice(0, 110)}...`);
      await probeUrl(s.url, s.headers, `B站 ${detail.qualities[0].label}`);
    } else {
      console.log('  房间未开播，跳过取流');
    }
  } catch (e) {
    console.error(`✗ B站: ${e}`);
  }
}

main();
