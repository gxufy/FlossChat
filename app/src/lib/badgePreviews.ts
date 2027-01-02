/*
 * A few of each badge service's badges, shown while a viewer points at
 * or tabs to a service they have no badge from on /badges (lib/missingBadges).
 * Picked by hand: up to five, animated ones first, a service's
 * tiers where it has them, never a badge made for one person, each checked
 * to load; the smaller copy where a service offers one (they show at 28px).
 * Previews' subscriber tiers are added in lib/missingBadges (FlossChat's own
 * copies). Keyed by provider, as in `community:<provider>:`. Browser-safe.
 */
export type BadgePreview = { title: string; url: string };

export const BADGE_PREVIEWS: Readonly<Record<string, readonly BadgePreview[]>> = {
  '7overlay': [
    { title: '7Overlay Pro 1 Month', url: 'https://7overlay.com/api/public/badges/pro_1/image.webp?size=64&v=1fe1a9cc4175ccda1029c4c0870b89b9c3cf8f74e10ae6f6c3606c488d018999' },
    { title: '7Overlay Founder', url: 'https://7overlay.com/api/public/badges/badge_cce7a54853f947e0a35a5f651cd7d30f/image.webp?size=64&v=a13f27c1a66e41074ff1024d1e7e286713b4765ba7d021a82a6a3c14ba278ce6' },
    { title: '7Overlay Early Bird', url: 'https://7overlay.com/api/public/badges/badge_053995bac7c04276b41b953de6c8ee96/image.webp?size=64&v=b700042bbcfc9f91d5cc40f47d6d6ef753ebc0aeb0ca73deda555f222151656a' },
    { title: '7Overlay Developer', url: 'https://7overlay.com/api/public/badges/badge_c8afe8cfb02347d798d8832bb0dc1416/image.webp?size=64&v=cf991bb7ffd8a5297e87d5738e1b3a8d6365f5be59424fab6c0fc159b64f64b6' },
    { title: '7Overlay Christmas 2026', url: 'https://7overlay.com/api/public/badges/badge_1080edec28254885813ac1caf56d0b84/image.webp?size=64&v=4d913b7bfb182c06d7353c8fe2cd585329cedb92d2fd7975c3f300b6a9cef89a' },
  ],
  '7tv': [
    { title: '7TV Subscriber - 2 Years', url: 'https://cdn.7tv.app/badge/01H85BS7G000020G66EN3RFP99/2x.webp' },
    { title: '7TV Subscriber - 3 Years', url: 'https://cdn.7tv.app/badge/01JAT9B20KQK8DK8FT13XV83YC/2x.webp' },
    { title: '7TV Subscriber - 4 Years', url: 'https://cdn.7tv.app/badge/01K4AM485ZQ49E3Q9GX8G60KFH/2x.webp' },
    { title: 'X-MAS 2025', url: 'https://cdn.7tv.app/badge/01KCEQKHXY2WYWAQZM0QHQXRQ5/2x.webp' },
    { title: 'Valentine\'s Gifter 2026', url: 'https://cdn.7tv.app/badge/01KH9H6MEQMRS1N2S3HT3TJ9JQ/2x.webp' },
  ],
  badgehq: [
    { title: 'BadgeHQ Supporter', url: 'https://www.badgehq.xyz/badges/v1/supporter-wave-2x.webp?v=5' },
    { title: 'BadgeHQ Super Supporter', url: 'https://www.badgehq.xyz/badges/v1/super-supporter-wave-2x.webp?v=5' },
    { title: 'BadgeHQ Mega Supporter', url: 'https://www.badgehq.xyz/badges/v1/mega-supporter-wave-2x.webp?v=5' },
    { title: 'BadgeHQ Top Supporter', url: 'https://www.badgehq.xyz/badges/v1/top-supporter-2x.webp?v=5' },
    { title: 'BadgeHQ Founder', url: 'https://www.badgehq.xyz/badges/v1/founder-2x.webp?v=5' },
  ],
  bluzyrino: [
    { title: 'Bluzyrino Tier1 Donor', url: 'https://bluzyrino-badge-registry.blu901-55.workers.dev/badges/tier1-36.gif?v=special-webp-v1' },
    { title: 'Bluzyrino Tier2 Donor', url: 'https://bluzyrino-badge-registry.blu901-55.workers.dev/badges/tier2-36.gif?v=special-webp-v1' },
    { title: 'Bluzyrino Tier3 Donor', url: 'https://bluzyrino-badge-registry.blu901-55.workers.dev/badges/tier3-36.gif?v=special-webp-v1' },
    { title: 'Bluzyrino Early Supporter', url: 'https://bluzyrino-badge-registry.blu901-55.workers.dev/badges/early-supporter-36.gif?v=special-webp-v1' },
    { title: 'Bluzyrino Founder', url: 'https://bluzyrino-badge-registry.blu901-55.workers.dev/badges/founder-36.gif?v=special-webp-v1' },
  ],
  bttv: [
    { title: 'NightDev Developer', url: 'https://cdn.betterttv.net/badges/developer.svg' },
    { title: 'BetterTTV Translator', url: 'https://cdn.betterttv.net/badges/translator.svg' },
    { title: 'NightDev Support Volunteer', url: 'https://cdn.betterttv.net/badges/support_volunteer.svg' },
    { title: 'BetterTTV Emote Approver', url: 'https://cdn.betterttv.net/badges/emote_approver.svg' },
  ],
  chatlee: [
    { title: 'Chatlee Bronze', url: 'https://api.chatlee.lol/api/files/chatlee_badges/n5n0s9tlhhcchpo/chatlee_bronze_96_pbvkqqshpc.webp?v=n5n0s9tlhhcchpo' },
    { title: 'Chatlee Silver', url: 'https://api.chatlee.lol/api/files/chatlee_badges/l5t92ek2a8mhelc/chatlee_silver_96_e4xwmt32rp.webp?v=l5t92ek2a8mhelc' },
    { title: 'Chatlee Gold', url: 'https://api.chatlee.lol/api/files/chatlee_badges/rgrjivaam8s2u8p/chatlee_gold_96_pqwv4yy3c5.webp?v=rgrjivaam8s2u8p' },
    { title: 'Chatlee Top Donor', url: 'https://api.chatlee.lol/api/files/chatlee_badges/bv5lsvlucu0ew0f/chatlee_og_crown_96_qmpwk50qfy_4tt805r7be.webp?v=bv5lsvlucu0ew0f' },
    { title: 'Chatlee OG Supporter', url: 'https://api.chatlee.lol/api/files/chatlee_badges/3refc6n9cuau145/chatlee_og_stamp_soft_96_i7yiirh1rb.webp?v=3refc6n9cuau145' },
  ],
  chatsen: [
    { title: 'Chatsen Developer', url: 'https://raw.githubusercontent.com/chatsen/resources/master/assets/nagato.gif' },
    { title: 'Chatsen Artist', url: 'https://raw.githubusercontent.com/chatsen/resources/master/assets/CrayonTime.gif' },
    { title: 'Chatsen Patreon Tier 1', url: 'https://raw.githubusercontent.com/chatsen/resources/master/assets/tier1.png' },
    { title: 'Chatsen Patreon Tier 2', url: 'https://raw.githubusercontent.com/chatsen/resources/master/assets/tier2.png' },
    { title: 'Chatsen Patreon Tier 3', url: 'https://raw.githubusercontent.com/chatsen/resources/master/assets/tier3.png' },
  ],
  chatterino: [
    { title: 'Chatterino Supporter', url: 'https://fourtf.com/chatterino/badges/supporter3x.png' },
    { title: 'Chatterino Top Donator', url: 'https://fourtf.com/chatterino/badges/topd3x.png' },
    { title: 'Chatterino Developer', url: 'https://fourtf.com/chatterino/badges/dev3x.png' },
    { title: 'Chatterino Contributor', url: 'https://fourtf.com/chatterino/badges/helper3x.png' },
    { title: 'Chatterino Special Pepe Badge', url: 'https://fourtf.com/chatterino/badges/pepe3x.png' },
  ],
  chatty: [
    { title: 'Chatty Supporter', url: 'https://tduva.com/img/chatty_badge_4.png' },
    { title: 'Chatty Developer', url: 'https://tduva.com/img/chatty_badge_wrench_4.png' },
    { title: 'Chatty Supporter (Aqua)', url: 'https://tduva.com/img/chatty_badge_aqua_4.png' },
    { title: 'Chatty Supporter (OrangeRed)', url: 'https://tduva.com/img/chatty_badge_orangered_4.png' },
    { title: 'Chatty Supporter (ForestGreen)', url: 'https://tduva.com/img/chatty_badge_forestgreen_4.png' },
  ],
  betterino: [
    { title: 'Betterino+ Month 1', url: 'https://cdn.ddrx.at/badges/better-plus/BetterinoT0.webp' },
    { title: 'Betterino+ Month 2', url: 'https://cdn.ddrx.at/badges/better-plus/month2-signalorange/BetterinoT0.webp' },
    { title: 'Betterino+ Month 4', url: 'https://cdn.ddrx.at/badges/better-plus/month4-royalblau/BetterinoT0.webp' },
    { title: 'Betterino Founders Badge', url: 'https://cdn.ddrx.at/badges/events/BetterinoT0.webp' },
  ],
  chatterinoplus: [
    { title: 'Chatterino+ PLUS', url: 'https://ws.chat.eblo.id/chat/static/pb-m1-v1-dark-36.png' },
    { title: 'Chatterino+ PLUS · 4 months', url: 'https://ws.chat.eblo.id/chat/static/pb-m4-v2-dark-36.png' },
    { title: 'Chatterino+ GTA VI', url: 'https://ws.chat.eblo.id/chat/static/pb-gta6-v2-dark-36.png' },
    { title: 'Chatterino+ Top-1 Leaderboard', url: 'https://ws.chat.eblo.id/chat/static/pb-lead1-v2-dark-36.png' },
  ],
  cyex: [
    { title: 'cyex founder', url: 'https://api.cyex.app/badges/v1/img/founder/2x.webp?v=603b72f5' },
    { title: 'cyex Prism Badge', url: 'https://api.cyex.app/badges/v1/img/supporter/2x.webp?v=c0bda7fd' },
    { title: 'cyex Admin', url: 'https://api.cyex.app/badges/v1/img/cyex-admin/2x.webp?v=00240632' },
    { title: 'cyex Beta Tester', url: 'https://api.cyex.app/badges/v1/img/cyex-tester/2x.webp?v=f20112a4' },
  ],
  dankchat: [
    { title: 'DankChat Supporter', url: 'https://api.dank.chat/badges/dank.png' },
    { title: 'DankChat Developer', url: 'https://api.dank.chat/badges/gold.png' },
    { title: 'DankChat Contributor', url: 'https://api.dank.chat/badges/contributor.png' },
    { title: 'DankChat QA', url: 'https://api.dank.chat/badges/qa.png' },
  ],
  eloward: [
    { title: 'EloWard Gold', url: 'https://eloward-cdn.unleashai.workers.dev/lol/gold_premium.webp' },
    { title: 'EloWard Emerald', url: 'https://eloward-cdn.unleashai.workers.dev/lol/emerald_premium.webp' },
    { title: 'EloWard Diamond', url: 'https://eloward-cdn.unleashai.workers.dev/lol/diamond.png' },
    { title: 'EloWard Master', url: 'https://eloward-cdn.unleashai.workers.dev/lol/master.png' },
    { title: 'EloWard Challenger', url: 'https://eloward-cdn.unleashai.workers.dev/lol/challenger.png' },
  ],
  enhancer: [
    { title: 'Enhancer Supporter: 1 month', url: 'https://cdn.enhancer.at/badge/85e30508e96ead50334b96bb70c37abd0328345fcd47f937cff18736109436d2/72.webp' },
    { title: '1st Enhancer Subscriber', url: 'https://cdn.enhancer.at/badge/e5406eb68b1f29a2a4caef43360b1eb5f7d2a5110f0e78ae91c122170e71e563/72.webp' },
    { title: 'Enhancer Patron', url: 'https://cdn.enhancer.at/badge/4621ee9973a55ebc6d586bfe68c6928adaf59454f5639545e3f7ddc9ebed0459/72.webp' },
    { title: 'Enhancer Founder', url: 'https://cdn.enhancer.at/badge/cabd77aed6f14ef48897e3f55630300a5739ebaac11e60d7129ccfc787123bb2/72.webp' },
    { title: 'Enhancer Developer', url: 'https://cdn.enhancer.at/badge/0730a697dd7ef175c79963378e95a1332d00811c7e844cc8152d71bdac1b227f/72.webp' },
  ],
  ffz: [
    { title: 'FFZ Supporter', url: 'https://cdn.frankerfacez.com/badge/3/4' },
    { title: 'FFZ Subwoofer', url: 'https://cdn.frankerfacez.com/badge/4/4' },
    { title: 'FFZ Developer', url: 'https://cdn.frankerfacez.com/badge/1/4' },
    { title: 'FFZ Bot', url: 'https://cdn.frankerfacez.com/badge/2/4' },
  ],
  ffzap: [
    { title: 'FFZ:AP Supporter', url: 'https://api.ffzap.com/v1/user/badge/11819690/3' },
    { title: 'FFZ:AP Supporter', url: 'https://api.ffzap.com/v1/user/badge/105788456/3' },
    { title: 'FFZ:AP Supporter', url: 'https://api.ffzap.com/v1/user/badge/4867723/3' },
    { title: 'FFZ:AP Supporter', url: 'https://api.ffzap.com/v1/user/badge/79064870/3' },
    { title: 'FFZ:AP Supporter', url: 'https://api.ffzap.com/v1/user/badge/28090045/3' },
  ],
  folhinha: [
    { title: 'Folhinha Supporter', url: 'https://folhinhabot.com/badges/sub3.webp' },
    { title: 'Folhinha Founder', url: 'https://folhinhabot.com/badges/founder3.webp' },
    { title: 'Folhinha Developer', url: 'https://folhinhabot.com/badges/dev3.webp' },
    { title: 'Folhinha Admin', url: 'https://folhinhabot.com/badges/admin3.webp' },
  ],
  homies: [
    { title: 'Homies Supporter', url: 'https://itzalex.github.io/badgesusers/supporter2/badge3x.png' },
    { title: 'Homies Supporter (Founder)', url: 'https://itzalex.github.io/badgesusers/supporter_founder2/badge3x.png' },
    { title: 'Homies Founder', url: 'https://itzalex.github.io/badgesusers/founder2/badge3x.png' },
    { title: 'Homies Developer', url: 'https://itzalex.github.io/badgesusers/dev/badge3x.png' },
    { title: 'Senior Homies Mod', url: 'https://itzalex.github.io/badgesusers/senior_mod/badge3x.png' },
  ],
  jilchat: [
    { title: 'JilChat Month 1', url: 'https://api.jil.chat/uploads/milestone-badges/e8e548db-e124-4b7d-ae3d-44c3e8cb85be.png' },
    { title: 'JilChat Month 3', url: 'https://api.jil.chat/uploads/milestone-badges/05012e98-380b-41e8-b7f0-936a76d4fa50.png' },
    { title: 'JilChat Month 6', url: 'https://api.jil.chat/uploads/milestone-badges/212b6d9c-b544-4408-9bd1-e62c770b7622.png' },
    { title: 'JilChat Founder', url: 'https://api.jil.chat/uploads/badges/662a747a-a3ea-4503-bd3f-27d29d9a4d58.png' },
    { title: 'JilChat Developer', url: 'https://api.jil.chat/uploads/badges/308fdfd3-64cd-47b9-bc9f-78ab1e908678.png' },
  ],
  jiltv: [
    { title: 'JilTV Doppler', url: 'https://cdn.jiltv.app/badges/1fc1d817e7dd320e074389f7632f2203cca882b45d0b01872eaf552507494362-128.webp' },
    { title: 'JilTV Hazard', url: 'https://cdn.jiltv.app/badges/44c9484d3ab2f4eaa822804fad6db7ec70a6cae5cba283dd43dfff2633e3f6bb-128.webp' },
    { title: 'JilTV Vice City Sunset', url: 'https://cdn.jiltv.app/badges/3e19b60b6c22cd10a1bb0b5568041e1936abf06f9ea038df6306bdf685890961-128.webp' },
    { title: 'JilTV Supporter - 3 Months', url: 'https://cdn.jiltv.app/badges/33a88cb7fe9395a7b23a3f86ab7fb9549fd0b3643dc9095c83bdc1d36d4d2287-128.png' },
    { title: 'JilTV Supporter - 1 Month', url: 'https://cdn.jiltv.app/badges/2877e28baf7d4a71c78a21604965c5ed0b298ae4ec45009e991006030e771f3d-128.png' },
  ],
  limerino: [
    { title: 'Limerino Founder', url: 'https://api.limerino.com/v1/badges/art/founder/4/2x.webp' },
    { title: 'Limerino Halloween 2026', url: 'https://api.limerino.com/v1/badges/art/halloween-2026/2/2x.webp' },
    { title: 'Limerino Holiday 2026', url: 'https://api.limerino.com/v1/badges/art/holiday-2026/2/2x.webp' },
  ],
  moddex: [
    { title: 'moddex supporter', url: 'https://moddex.tv/badges/supporter/4x.webp' },
    { title: 'moddex top supporter', url: 'https://moddex.tv/badges/top-supporter/4x.webp' },
    { title: 'moddex verified', url: 'https://moddex.tv/badges/verified/4x.webp' },
    { title: 'moddex admin', url: 'https://moddex.tv/badges/admin/4x.webp' },
  ],
  moltorino: [
    { title: 'Moltorino Supporter', url: 'https://api.moltorino.com/badges/assets/supporter/2x.webp?asset=1' },
    { title: 'Moltorino Supporter+', url: 'https://api.moltorino.com/badges/assets/supporter_plus/2x.webp?asset=6' },
    { title: 'Moltorino Supporter++', url: 'https://api.moltorino.com/badges/assets/supporter_plus_plus/2x.webp?asset=5' },
    { title: 'Moltorino Top Donor', url: 'https://api.moltorino.com/badges/assets/top_donor/2x.webp?asset=1' },
    { title: 'Moltorino Founder', url: 'https://api.moltorino.com/badges/assets/founder/2x.webp?asset=1' },
  ],
  pears: [
    { title: 'pears.fyi supporter', url: 'https://pears.fyi/badges/supporter.webp' },
    { title: 'pears.fyi pink supporter', url: 'https://pears.fyi/badges/supporter-pink.webp' },
    { title: 'pears.fyi diamond supporter', url: 'https://pears.fyi/badges/supporter-diamond.webp?v=2' },
    { title: 'pears.fyi founder', url: 'https://pears.fyi/badges/founder.webp' },
    { title: 'pears.fyi Christmas 2026', url: 'https://pears.fyi/badges/christmas.webp' },
  ],
  polandbot: [
    { title: 'PolandBOT admin', url: 'https://devpoland.xyz/badges/4x/admin.avif' },
    { title: 'PolandBOT gambler_top', url: 'https://devpoland.xyz/badges/4x/gambler_top.avif' },
    { title: 'PolandBOT streamer_top', url: 'https://devpoland.xyz/badges/4x/streamer_top.avif' },
    { title: 'PolandBOT supporter', url: 'https://devpoland.xyz/badges/4x/supporter.avif' },
    { title: 'PolandBOT developer', url: 'https://devpoland.xyz/badges/4x/developer.avif' },
  ],
  polita: [
    { title: 'Polita Founder', url: 'https://polita.bot/badge-api/badges/_thumbs/polita_founder_1_1.webp' },
    { title: 'Polita Level 15', url: 'https://polita.bot/badge-api/badges/_thumbs/level_15_coin.webp' },
    { title: 'Polita Vanta', url: 'https://polita.bot/badge-api/badges/_thumbs/vanta.webp' },
  ],
  satorino: [
    { title: 'Satorino supporter', url: 'https://satorino.satos.cc/badges/tier5-v4.webp' },
    { title: 'Satorino supporter +', url: 'https://satorino.satos.cc/badges/tier10-v2.webp' },
    { title: 'Satorino mega supporter', url: 'https://satorino.satos.cc/badges/tier20-v2.webp' },
    { title: 'Satorino founder', url: 'https://satorino.satos.cc/badges/founder-v4.webp' },
    { title: 'Satorino developer', url: 'https://satorino.satos.cc/badges/dev.webp' },
  ],
  solrino: [
    { title: 'Solrino Supporter+++', url: 'https://solrino.solrino-badge-server.workers.dev/assets/badges/sizes/supporter_plus_plus_plus/2x.webp?v=5' },
    { title: 'Solrino Top Donor', url: 'https://solrino.solrino-badge-server.workers.dev/assets/badges/sizes/top_donor/2x.webp?v=5' },
    { title: 'Solrino #1 Donor', url: 'https://solrino.solrino-badge-server.workers.dev/assets/badges/sizes/number_one_donor/2x.webp?v=5' },
    { title: 'Solrino Early Supporter', url: 'https://solrino.solrino-badge-server.workers.dev/assets/badges/sizes/obsidian/2x.webp' },
    { title: 'Solrino Founder', url: 'https://solrino.solrino-badge-server.workers.dev/assets/badges/sizes/founder/2x.webp' },
  ],
  streamnook: [
    { title: 'StreamNook Subscriber', url: 'https://streamnook.app/cosmetics/streamnook-badge-gold-animated.webp' },
    { title: 'StreamNook Kindred', url: 'https://cdn.streamnook.app/badges/kindred.webp?v=2' },
    { title: 'StreamNook Tesseract', url: 'https://cdn.streamnook.app/badges/streamnook-tesseract.webp?v=2' },
    { title: 'StreamNook Möbius', url: 'https://cdn.streamnook.app/badges/streamnook-mobius.webp?v=2' },
    { title: 'StreamNook Uplift', url: 'https://cdn.streamnook.app/badges/uplift.webp?v=2' },
  ],
  turteg: [
    { title: 'TurtegBot Supporter', url: 'https://i.xslash.ovh/turtegbot/badges/supporter/4x.webp' },
    { title: 'TurtegBot Moderator', url: 'https://i.xslash.ovh/turtegbot/badges/moderator/4x.webp' },
    { title: 'TurtegBot Moderator+', url: 'https://i.xslash.ovh/turtegbot/badges/moderator+/4x.webp' },
    { title: 'TurtegBot Partner', url: 'https://i.xslash.ovh/turtegbot/badges/partner/4x.webp' },
    { title: 'TurtegBot Admin', url: 'https://i.xslash.ovh/turtegbot/badges/admin/4x.webp' },
  ],
  twir: [
    { title: 'Twir', url: 'https://s3.twir.app/badges/2467747f-8baa-4b42-81dd-396acfd772b9.svg' },
    { title: 'Twir Contributor', url: 'https://s3.twir.app/badges/32fa2064-7b9e-480d-8092-fa0895c8abdc.svg' },
    { title: 'Twir Translator', url: 'https://s3.twir.app/badges/be00f5d1-9cd1-42be-941d-af18fec17887.svg' },
    { title: 'Twir Team', url: 'https://s3.twir.app/badges/1ce32099-bd9c-4ef3-ac37-1ed1e4d4ffe3.svg' },
    { title: 'Twir Money Supporter', url: 'https://s3.twir.app/badges/66d25295-fdee-4cf8-b20c-dde5ba607f72.svg' },
  ],
  uchat: [
    { title: 'UChat Developer uni', url: 'https://cdn.unii.dev/badges/UChat/dev_uni/animated/4x.webp' },
  ],
  wydios: [
    { title: 'Wydios Owner', url: 'https://cdn.wydios.de/badges/owner/36.gif' },
    { title: 'Wydios Supporter', url: 'https://cdn.wydios.de/badges/supporter/36.gif' },
  ],
  yautc: [
    { title: 'YAUTC Developer', url: 'https://cdn.unii.dev/badges/YAUTC/dev_0/static/4x.webp' },
    { title: 'YAUTC Contributor', url: 'https://cdn.unii.dev/badges/YAUTC/contributor_0/static/4x.webp' },
  ],
};
