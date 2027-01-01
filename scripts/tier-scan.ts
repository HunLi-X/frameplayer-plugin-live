// 扫一批虎牙房间，找出带 蓝光30M / 2K / 4K 档位的，并测试真30M（ratio=30000+codec=264）
// 与高档位的可播性（无登录预期 403，有登录 Cookie 时应可拿）。
// 用法：bun scripts/tier-scan.ts [房间号...]

import { huyaDetail, huyaStream } from '../src/lib/huya';

const rooms = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['485503', 'lpl', '1135295', '660145', '2200115', '333003', '1337394'];

for (const room of rooms) {
  try {
    const d = await huyaDetail(room);
    if (!d.live) {
      console.log(`${room}: 未开播`);
      continue;
    }
    console.log(`${room}: ${d.streamer}《${d.title.slice(0, 16)}》档位: ${d.qualities.map((q) => `${q.label}:${q.id}`).join(', ')}`);
    const thirty = d.qualities.find((q) => q.id === '30000');
    if (thirty) {
      const s = await huyaStream(room, '30000');
      const r = await fetch(s.url, { headers: s.headers });
      if (r.body) await r.body.cancel();
      console.log(`  [${thirty.label}] ratio=30000&codec=264 -> HTTP ${r.status}（403=需要登录，属预期）`);
    }
  } catch (e) {
    console.log(`${room}: ${(e as Error).message}`);
  }
}
