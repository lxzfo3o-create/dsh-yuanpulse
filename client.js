/**
 * YuanPulse client — a live, zero-token view over the host projection.
 *
 * Nothing here calls a model or does arithmetic that belongs in the ledger.
 * The dock, deck and per-turn stamp render the same pushed `yuanPulse`
 * projection. While the ledger is open, the client reads the host's local
 * price-sync status (and asks it to check official pricing on demand); the
 * host alone validates and commits new snapshots. Money is formatted straight
 * from integer nano-CNY strings; JavaScript Number never touches an amount.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-yuanpulse',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } = React
    const h = React.createElement
    const useIsoLayoutEffect = useLayoutEffect || useEffect

    const NS = 'yuanPulse'
    const PROJECTION_KEY = 'yuanPulse'
    const STYLE_ID = 'dsh-yuanpulse/style'
    const MAX_TURNS_CLOSED = 8
    const MAX_CALLS_PER_TURN = 8
    const MAX_RECENT_DRAWN = 160
    const BEIJING_OFFSET = 8 * 60 * 60 * 1000
    const RATE_STATUS_PATH = '/yuanpulse/rates'
    const RATE_POLL_LIVE_MS = 15_000
    const RATE_POLL_BUSY_MS = 800
    const RATE_POLL_RETRY_MS = 8_000
    const SESSION_STATUS_PATH = '/yuanpulse/sessions'
    const SESSION_POLL_MS = 20_000
    const SESSION_SPARK_POINTS = 16
    const FONT_STORAGE_KEY = 'dsh-yuanpulse.font-size'
    const FONT_SIZE_DEFAULT = 12.5
    const FONT_SIZE_MIN = 11
    const FONT_SIZE_MAX = 16
    const FONT_SIZE_STEP = 0.5

    /* ------------------------------------------------------------------ */
    /* Copy: Chinese is the authoring locale; English mirrors every key.   */
    /* ------------------------------------------------------------------ */

    const zh = {
      'common.unknown': '未知模型',
      'common.unpriced': '待核价',
      'common.session': '会话整理',
      'dock.brand': '元息',
      'dock.aria': '元息账本：已定价回执小计 {money}，{tier}；点击查看完整账本',
      'dock.turn': '本轮',
      'dock.syncing': '同步中…',
      'dock.waitingReceipt': '待回执',
      'dock.unpricedExtra': '另 {count} 笔待核',
      'dock.gaps': '缺口 {count}',
      'dock.gapsTitle': '{count} 条调用事件没有可用 token 回执，未计入金额；点开查看分类',
      'dock.open': '打开元息账本',
      'dock.close': '收起元息账本',
      'tier.idle': '待命',
      'tier.peak': '高峰',
      'tier.offpeak': '空闲',
      'tier.range': '区间',
      'tier.unpriced': '待核价',
      'tier.idleTitle': '尚无回执',
      'tier.peakTitle': '最近回执 · 工作日高峰价',
      'tier.offTitle': '最近回执 · 空闲时段价',
      'tier.rangeTitle': '最近回执 · 峰谷时段待定，按区间呈现',
      'tier.unpricedTitle': '最近回执 · 不在可定价范围，未估算',
      'deck.title': '元息 · 本会话账本',
      'deck.live': '实时投影',
      'deck.liveTitle': '随会话事件到账实时更新；价目联网同步状态见最近回执费率',
      'deck.close': '关闭元息账本',
      'deck.eyebrow': '本会话 · 已定价回执小计',
      'deck.eyebrowWaiting': '本会话 · 等待首笔可用回执',
      'deck.heroWaiting': '待回执',
      'deck.heroRange': '峰谷待定区间',
      'deck.calls': '{count} 次模型调用',
      'deck.tokens': '{count} tokens',
      'deck.cacheSaved': '缓存已省 {money}',
      'deck.cacheSavedTitle': '相较同一批缓存命中 token 按未命中输入价计费的差额，仅含已定价回执',
      'deck.nonfinal': '公开目录价 · 非最终账单',
      'anat.title': '费用构成',
      'anat.cache': '缓存命中',
      'anat.input': '未命中输入',
      'anat.output': '输出',
      'anat.write': '缓存写入',
      'anat.tokens': '{count} tok',
      'anat.pricedNote': '条形按已定价费用拆分；token 为全部已报回执合计。',
      'anat.unpricedNote': '存在待核价回执：费用仅反映已定价部分，token 仍如实计入。',
      'rate.title': '最近回执费率',
      'rate.peak': '高峰价',
      'rate.offpeak': '空闲价',
      'rate.range': '时段待定',
      'rate.unpriced': '待核价',
      'rate.waiting': '等待首笔回执',
      'rate.waitingNote': '第一笔带用量的模型调用落账后，这里会显示适用模型与费率。',
      'rate.cache': '缓存命中',
      'rate.input': '未命中输入',
      'rate.output': '输出',
      'rate.unit': '元 / 百万 tok',
      'rate.peakRule': '高峰：工作日 09–12 / 14–18 · 北京时间',
      'rate.offpeakRule': '周末、法定节假日及其余时段按空闲价',
      'rate.unknown': '目录外路线',
      'rate.source': '官方价目 · {date} 核对',
      'rate.syncPending': '自动查价 · 正在连接…',
      'rate.syncChecking': '自动查价 · 正在核对官方页…',
      'rate.syncLive': '自动查价 · {time} 已同步',
      'rate.syncError': '自动查价异常 · 沿用上版价目',
      'rate.syncUnavailable': '自动查价暂不可用 · 沿用上版价目',
      'rate.syncCheckingTitle': '正在匿名读取 DeepSeek 官方人民币价目页，校验通过后自动生效。',
      'rate.syncLiveTitle': '宿主定时匿名读取官方人民币价目页（不经模型 API）。仅当解析校验通过且价目有变化时追加新快照：新回执用新价，旧回执保持原价。',
      'rate.syncErrorTitle': '最近一次联网查价未成功（{reason}），仍沿用上次验证通过的价目；已入账金额不会被重写。',
      'rate.syncUnavailableTitle': '尚未连上本地价目服务，暂时显示最近核对的官方价目；稍后会自动重试。',
      'rate.syncStorageTitle': '新价目已生效，但本次未能写入本地缓存；当前运行期间仍会沿用最新价目。',
      'rate.syncLastGood': '上次成功：{time}',
      'rate.refresh': '立即查价',
      'rate.refreshTitle': '立即匿名核对一次官方人民币价目页；不使用模型，不消耗模型 token',
      'issue.route': '非内置 DeepSeek 官方路线，不在本目录价适用范围。',
      'issue.cache-write': '回执含缓存写入 token；写入费率尚未经官方确认，因此未估算金额。',
      'issue.time': '回执缺少有效时间，无法确定峰谷价。',
      'issue.out-of-catalog': '回执早于当前价目生效日，未套用现行价格。',
      'issue.generic': '该回执不在可定价范围，未估算金额。',
      'turn.section': '逐轮回执',
      'turn.note': '新 → 旧 · 随回执实时更新',
      'turn.label': '第 {turn} 轮',
      'turn.session': '会话整理',
      'turn.calls': '{count} 次调用',
      'turn.unpricedExtra': '+{count} 待核',
      'turn.expand': '展开{label}调用明细',
      'turn.collapse': '收起{label}调用明细',
      'turn.more': '另有 {count} 笔未逐笔展示，均已计入本轮合计。逐笔明细保留最近 {kept} 笔。',
      'turn.showAll': '展开全部 {count} 轮',
      'turn.showLess': '只看最近 {count} 轮',
      'turn.detailNote': '逐笔明细保留最近 {kept} 笔调用；全部合计覆盖完整会话。',
      'turn.empty': '还没有带用量的回执。',
      'turn.emptyHint': '模型调用落账后，逐轮费用会实时出现在这里。',
      'call.message': '模型回复',
      'call.attempt': '失败尝试',
      'call.compaction': '上下文压缩',
      'call.tokens': '入 {input} · 缓 {cache} · 出 {output}',
      'call.write': '写 {count}',
      'gaps.title': '回执缺口 · {count} 条',
      'gaps.desc': '这些调用事件没有可用的服务端用量回执。它们未计入上方金额，也没有被估算成 ¥0。',
      'gaps.interrupted': '中断消息 · 无用量',
      'gaps.interruptedTip': 'assistant/message 被中断，事件未携带 usage。',
      'gaps.messages': '消息 · 无用量',
      'gaps.messagesTip': 'assistant/message 未携带 usage。',
      'gaps.attempts': '失败尝试 · 无用量',
      'gaps.attemptsTip': 'assistant/attempt 未携带 usage；上游可能已计费也可能未计费。',
      'gaps.invalid': '用量字段校验未通过',
      'gaps.invalidTip': '回执存在，但 token 字段缺失、类型错误或彼此不一致。',
      'gaps.titleEvent': '标题生成请求',
      'gaps.titleEventTip': 'session/title-llm-request 未提供 token 用量；已按请求计数一次。',
      'gaps.webSearch': '联网模型请求',
      'gaps.webSearchTip': 'web/deepseek-search-llm-request 未提供 token 用量；已按请求计数一次。',
      'gaps.other': '其他 */llm-request',
      'gaps.otherTip': '未知的新模型请求事件未提供可解析的用量。',
      'gaps.clean': '回执自检通过：已识别的已报调用均通过用量校验，未见缺口。',
      'notice.unpricedTitle': '待核价 · {count} 笔',
      'notice.unpricedDesc': '{tokens} tokens 来自当前价目无法定价的回执。款项未计入上方金额，也未按 ¥0 处理；可展开逐轮明细查看原因。',
      'notice.rangeTitle': '峰谷待定 · 区间金额 · {count} 笔',
      'notice.rangeDesc': '这些回执落在法定节假日、调休桥接日、跨时段或未知年份等日历边界。按可能的空闲价与高峰价同时给出上下界，不硬猜一个精确值。',
      'method.summary': '计价口径与数据来源',
      'method.li1': '只读本机会话事件，投影在宿主内完成；宿主另会定时匿名只读官方人民币价目页，核验后自动追加价目快照。整个插件不调用模型、不嵌入提示词、不向官方发送会话或密钥；因此自身零模型 token。',
      'method.li2': '逐笔金额 = 回执中各计费桶 token × 公开单价；内部用整数纳元（1 元 = 1,000,000,000 纳元）全精度累计，不作浮点运算。界面金额只在显示时四舍五入保留四位小数，不回写账本。',
      'method.li3': '以回执到达时间套用价目，峰谷按北京时间判定。工作日 09:00–12:00、14:00–18:00 为高峰；其余时段与周末、法定节假日按空闲价。',
      'method.li4': '缓存写入、未知路线、缺失有效时间、早于价目生效日的回执保持待核价；法定假日/调休或未来日历不确定时用区间呈现，不伪造点值。',
      'method.li5': '上方金额是公开 API 目录价参考，不是最终账单：平台折扣、赠金、代金券，独立搜索/OCR/语音接口，以及未携带用量的辅助请求均不在此金额内；请以平台账单为准。',
      'method.priceSummary': '完整官方价目（元 / 百万 tokens）',
      'method.model': '模型',
      'method.cache': '缓存',
      'method.input': '输入',
      'method.output': '输出',
      'method.offpeak': '空闲',
      'method.peak': '高峰',
      'method.verified': '价签版本 {version} · {date} 核对',
      'method.source': '打开官方价目原文',
      'footer.zero': '元息 YUANPULSE · 本地投影 · 零推理调用',
      'footer.nonfinal': '公开目录价 ≠ 最终账单',
      'tail.turn': '第 {turn} 轮',
      'tail.session': '会话整理',
      'tail.calls': '{count} 次调用',
      'tail.saved': '缓存省 {money}',
      'tail.unpricedExtra': '+{count} 待核',
      'tail.title': '元息 · 按公开人民币目录价折算的逐轮回执；点击输入框旁的“元息”查看完整账本',
      'nav.aria': '账本视图',
      'nav.session': '本会话账本',
      'nav.overview': '会话总览',
      'font.label': '字号',
      'font.aria': '调整账本字号',
      'session.noReceipt': '无可用回执',
      'session.costTitle': '元息 · 本会话已定价回执：{money}',
      'session.costRangeTitle': '元息 · 本会话已定价回执区间：{money}',
      'session.unpricedTitle': '元息 · 另有 {count} 笔回执待核价，未估算为 ¥0',
      'session.gapBadge': '缺口 {count}',
      'session.gapTitle': '元息 · 另有 {count} 条调用事件没有可用用量回执，未计入金额',
      'trend.label': '逐轮费用趋势',
      'trend.window': '最近 {count} 轮',
      'trend.aria': '最近 {count} 轮已定价费用趋势，取区间上限',
      'overview.eyebrow': '全部会话 · 已定价回执合计',
      'overview.noCost': '尚无已定价回执',
      'overview.count': '{count} 个会话',
      'overview.sort': '排序',
      'overview.sortAria': '会话排序方式',
      'overview.sortExpensive': '最贵优先',
      'overview.sortRecent': '最近活跃',
      'overview.expensiveHint': '按已定价回执的高值排序，上限相同再比较低值',
      'overview.recentHint': '按最近一笔回执时间排序',
      'overview.generatedAt': '{time} 更新',
      'overview.stale': '实时汇总暂不可用，显示上次结果',
      'overview.unavailable': '实时会话汇总暂不可用',
      'overview.unavailableHint': '宿主服务尚未就绪；稍后重试，本会话账本不受影响。',
      'overview.loading': '正在汇总本机会话回执…',
      'overview.refreshing': '正在刷新…',
      'overview.refresh': '刷新',
      'overview.refreshTitle': '立即在宿主本地重新汇总全部会话；不调用模型',
      'overview.skipped': '{count} 个会话暂不可读取',
      'overview.sortNote': '排序取已定价费用高值，区间按上限；未定价与缺口不计入金额。',
      'overview.colSession': '会话',
      'overview.colTrend': '逐轮趋势',
      'overview.colCost': '已定价费用',
      'overview.empty': '还没有可汇总的会话回执。',
      'overview.emptyHint': '开始对话后，这里会自动出现本机会话费用排行。',
      'overview.untitled': '未命名会话 · {short}',
      'overview.current': '当前',
      'overview.richest': '最高',
      'overview.meta': '{calls} 次调用 · {tokens} tokens',
      'overview.unpricedExtra': '另 {count} 笔待核',
      'overview.gapsSub': '另有缺口 {count}',
      'overview.rowTrend': '「{title}」逐轮已定价费用趋势',
    }

    const en = {
      'common.unknown': 'Unknown model',
      'common.unpriced': 'Unpriced',
      'common.session': 'Session housekeeping',
      'dock.brand': 'YuanPulse',
      'dock.aria': 'YuanPulse ledger: priced receipt subtotal {money}, {tier}; open the full ledger',
      'dock.turn': 'This turn',
      'dock.syncing': 'Syncing…',
      'dock.waitingReceipt': 'Awaiting receipts',
      'dock.unpricedExtra': '+{count} unpriced',
      'dock.gaps': '{count} gaps',
      'dock.gapsTitle': '{count} call events have no usable token receipt and are excluded from the subtotal; open for details',
      'dock.open': 'Open YuanPulse ledger',
      'dock.close': 'Close YuanPulse ledger',
      'tier.idle': 'Idle',
      'tier.peak': 'Peak',
      'tier.offpeak': 'Off-peak',
      'tier.range': 'Range',
      'tier.unpriced': 'Unpriced',
      'tier.idleTitle': 'No receipts yet',
      'tier.peakTitle': 'Latest receipt · weekday peak rate',
      'tier.offTitle': 'Latest receipt · off-peak rate',
      'tier.rangeTitle': 'Latest receipt · peak/off-peak boundary, shown as a range',
      'tier.unpricedTitle': 'Latest receipt · outside the priced scope, not estimated',
      'deck.title': 'YuanPulse · Session ledger',
      'deck.live': 'Live projection',
      'deck.liveTitle': 'Updated as session events arrive; live pricing-sync state appears with the latest-receipt rates',
      'deck.close': 'Close YuanPulse ledger',
      'deck.eyebrow': 'This session · priced receipt subtotal',
      'deck.eyebrowWaiting': 'This session · awaiting the first usable receipt',
      'deck.heroWaiting': 'Awaiting receipts',
      'deck.heroRange': 'Peak/off-peak interval',
      'deck.calls': '{count} model calls',
      'deck.tokens': '{count} tokens',
      'deck.cacheSaved': 'Cache saved {money}',
      'deck.cacheSavedTitle': 'Difference versus billing the same cache-hit tokens as uncached input; priced receipts only',
      'deck.nonfinal': 'Public list price · not a final invoice',
      'anat.title': 'Cost breakdown',
      'anat.cache': 'Cache hits',
      'anat.input': 'Uncached input',
      'anat.output': 'Output',
      'anat.write': 'Cache writes',
      'anat.tokens': '{count} tok',
      'anat.pricedNote': 'The bar splits priced cost; token counts cover every receipt that reported usage.',
      'anat.unpricedNote': 'Unpriced receipts exist: cost shows the priced portion only, while token counts still include every reported token.',
      'rate.title': 'Latest receipt rates',
      'rate.peak': 'Peak',
      'rate.offpeak': 'Off-peak',
      'rate.range': 'Boundary range',
      'rate.unpriced': 'Unpriced',
      'rate.waiting': 'Awaiting the first receipt',
      'rate.waitingNote': 'The first model call with usage will show its model and applicable rates here.',
      'rate.cache': 'Cache hit',
      'rate.input': 'Uncached input',
      'rate.output': 'Output',
      'rate.unit': 'CNY / million tok',
      'rate.peakRule': 'Peak: weekdays 09–12 / 14–18 · Beijing time',
      'rate.offpeakRule': 'Weekends, public holidays and all other hours are off-peak',
      'rate.unknown': 'Route outside catalog',
      'rate.source': 'Official pricing · checked {date}',
      'rate.syncPending': 'Auto-check · connecting…',
      'rate.syncChecking': 'Auto-check · verifying official page…',
      'rate.syncLive': 'Auto-check · synced {time}',
      'rate.syncError': 'Auto-check failed · using last verified rates',
      'rate.syncUnavailable': 'Auto-check unavailable · using last verified rates',
      'rate.syncCheckingTitle': 'Reading DeepSeek’s official CNY pricing page anonymously; changes apply only after validation passes.',
      'rate.syncLiveTitle': 'The host periodically reads the official CNY pricing page anonymously (never through the model API). Only a validated change appends a snapshot: new receipts use new rates, while old receipts keep their original rates.',
      'rate.syncErrorTitle': 'The latest live check did not succeed ({reason}); the last verified price book remains in use and settled receipts are never rewritten.',
      'rate.syncUnavailableTitle': 'The local pricing service is not reachable yet; showing the last verified official rates and retrying automatically.',
      'rate.syncStorageTitle': 'New rates are active, but this cache write failed; they remain in use for this run.',
      'rate.syncLastGood': 'Last success: {time}',
      'rate.refresh': 'Check now',
      'rate.refreshTitle': 'Check the official CNY pricing page anonymously now; uses no model and costs no model tokens',
      'issue.route': 'This is not a built-in official DeepSeek route and is outside this public price book.',
      'issue.cache-write': 'The receipt contains cache-write tokens; their official rate is not yet confirmed, so no amount was estimated.',
      'issue.time': 'The receipt has no valid timestamp, so its peak/off-peak band cannot be determined.',
      'issue.out-of-catalog': 'The receipt predates the current price book and was not repriced with today’s rates.',
      'issue.generic': 'This receipt is outside the priced scope and was not estimated.',
      'turn.section': 'Turn receipts',
      'turn.note': 'New → old · updates as receipts arrive',
      'turn.label': 'Turn {turn}',
      'turn.session': 'Session housekeeping',
      'turn.calls': '{count} calls',
      'turn.unpricedExtra': '+{count} unpriced',
      'turn.expand': 'Expand calls in {label}',
      'turn.collapse': 'Collapse calls in {label}',
      'turn.more': '{count} more calls are not shown individually, but all are included in this turn. Per-call details retain the latest {kept} calls.',
      'turn.showAll': 'Show all {count} turns',
      'turn.showLess': 'Show only the latest {count} turns',
      'turn.detailNote': 'Per-call details retain the latest {kept} calls; all totals cover the complete session.',
      'turn.empty': 'No receipts with usage yet.',
      'turn.emptyHint': 'As model calls settle, per-turn cost will appear here live.',
      'call.message': 'Response',
      'call.attempt': 'Failed attempt',
      'call.compaction': 'Compaction',
      'call.tokens': 'in {input} · cache {cache} · out {output}',
      'call.write': 'write {count}',
      'gaps.title': 'Receipt gaps · {count}',
      'gaps.desc': 'These call events have no usable provider usage receipt. They are excluded from the amount above and are never silently shown as ¥0.',
      'gaps.interrupted': 'Interrupted messages · no usage',
      'gaps.interruptedTip': 'assistant/message was interrupted and carried no usage field.',
      'gaps.messages': 'Messages · no usage',
      'gaps.messagesTip': 'assistant/message arrived without usage.',
      'gaps.attempts': 'Failed attempts · no usage',
      'gaps.attemptsTip': 'assistant/attempt carried no usage; upstream may or may not have billed it.',
      'gaps.invalid': 'Invalid usage fields',
      'gaps.invalidTip': 'A receipt exists, but token buckets were missing, malformed or inconsistent.',
      'gaps.titleEvent': 'Title-generation requests',
      'gaps.titleEventTip': 'session/title-llm-request supplied no token usage; each request is counted once.',
      'gaps.webSearch': 'Web-search model requests',
      'gaps.webSearchTip': 'web/deepseek-search-llm-request supplied no token usage; each request is counted once.',
      'gaps.other': 'Other */llm-request events',
      'gaps.otherTip': 'An unknown future model-request event supplied no parseable usage.',
      'gaps.clean': 'Receipt check passed: every recognized reported call validated, with no gaps found.',
      'notice.unpricedTitle': 'Unpriced · {count} calls',
      'notice.unpricedDesc': '{tokens} tokens came from receipts the current price book cannot price. They are excluded from the amount above, not treated as ¥0; expand turns for the reason.',
      'notice.rangeTitle': 'Band uncertain · interval amount · {count} calls',
      'notice.rangeDesc': 'These receipts fall on a public-holiday, adjusted-workday, cross-band or future-calendar boundary. Both the possible off-peak and peak readings are shown as an interval instead of guessing a single number.',
      'method.summary': 'Method, scope and sources',
      'method.li1': 'Reads local session events; projection runs in the host. The host also periodically reads the official CNY pricing page anonymously and appends a snapshot only after validation. The plugin makes no model calls, adds no prompts and sends no session data or keys to the provider, so it costs zero extra model tokens.',
      'method.li2': 'Per-call amount = provider receipt token bucket × published rate. Totals accumulate in full-precision integer nano-CNY (1 CNY = 1,000,000,000 nano-CNY), never floating point. Displayed amounts are rounded half-up to four decimals for display only and never written back to the ledger.',
      'method.li3': 'Rates are chosen by receipt arrival time, in Beijing time. Weekdays 09:00–12:00 and 14:00–18:00 are peak; all other hours, weekends and public holidays are off-peak.',
      'method.li4': 'Cache writes, unknown routes, missing valid timestamps and receipts before the effective date stay unpriced. Uncertain holiday/adjusted-day/future calendars render intervals rather than fabricated point estimates.',
      'method.li5': 'The amount above is a public API list-price reference, not a final invoice. Platform discounts, credits, coupons, separate search/OCR/audio APIs and auxiliary requests without usage are outside this ledger; defer to your platform bill.',
      'method.priceSummary': 'Full official price book (CNY / million tokens)',
      'method.model': 'Model',
      'method.cache': 'Cache',
      'method.input': 'Input',
      'method.output': 'Output',
      'method.offpeak': 'Off-peak',
      'method.peak': 'Peak',
      'method.verified': 'Price book {version} · checked {date}',
      'method.source': 'Open official pricing source',
      'footer.zero': 'YUANPULSE · local projection · zero inference calls',
      'footer.nonfinal': 'Public list price ≠ final invoice',
      'tail.turn': 'Turn {turn}',
      'tail.session': 'Session housekeeping',
      'tail.calls': '{count} calls',
      'tail.saved': 'cache saved {money}',
      'tail.unpricedExtra': '+{count} unpriced',
      'tail.title': 'YuanPulse · per-turn receipt at public CNY API list price; click YuanPulse beside the composer for the full ledger',
      'nav.aria': 'Ledger views',
      'nav.session': 'Session ledger',
      'nav.overview': 'All sessions',
      'font.label': 'Size',
      'font.aria': 'Adjust ledger text size',
      'session.noReceipt': 'No usable receipts',
      'session.costTitle': 'YuanPulse · this session, priced receipts: {money}',
      'session.costRangeTitle': 'YuanPulse · this session, priced receipt range: {money}',
      'session.unpricedTitle': 'YuanPulse · {count} more receipts are awaiting a price and were not treated as ¥0',
      'session.gapBadge': '{count} gaps',
      'session.gapTitle': 'YuanPulse · {count} call events have no usable usage receipt and are excluded from money',
      'trend.label': 'Cost by turn',
      'trend.window': 'last {count} turns',
      'trend.aria': 'Priced cost trend for the last {count} turns, using the upper bound of each range',
      'overview.eyebrow': 'All sessions · priced receipt subtotal',
      'overview.noCost': 'No priced receipts yet',
      'overview.count': '{count} sessions',
      'overview.sort': 'Sort',
      'overview.sortAria': 'Sort sessions',
      'overview.sortExpensive': 'Costliest first',
      'overview.sortRecent': 'Most recent',
      'overview.expensiveHint': 'Order by the high bound of priced receipts, then by the low bound',
      'overview.recentHint': 'Order by the latest receipt time',
      'overview.generatedAt': 'Updated {time}',
      'overview.stale': 'Live rollup unavailable; showing the last result',
      'overview.unavailable': 'The live session rollup is unavailable',
      'overview.unavailableHint': 'The host service is not ready yet; try again shortly. Your session ledger is unaffected.',
      'overview.loading': 'Rolling up local session receipts…',
      'overview.refreshing': 'Refreshing…',
      'overview.refresh': 'Refresh',
      'overview.refreshTitle': 'Recompute the local roll-up of every session now on the host; uses no model',
      'overview.skipped': '{count} sessions could not be read',
      'overview.sortNote': 'Sorting uses the priced high bound, or the upper end of a range; unpriced calls and gaps are excluded from money.',
      'overview.colSession': 'Session',
      'overview.colTrend': 'Turn trend',
      'overview.colCost': 'Priced cost',
      'overview.empty': 'No session receipts to summarize yet.',
      'overview.emptyHint': 'Start a conversation and the local session cost ranking will appear here automatically.',
      'overview.untitled': 'Untitled session · {short}',
      'overview.current': 'Current',
      'overview.richest': 'Highest',
      'overview.meta': '{calls} calls · {tokens} tokens',
      'overview.unpricedExtra': '+{count} unpriced',
      'overview.gapsSub': '{count} more gaps',
      'overview.rowTrend': 'Priced cost by turn for “{title}”',
    }

    function translate(dict, key, params) {
      const template = dict[key] === undefined ? key : dict[key]
      return template.replace(/\{(\w+)\}/g, (_, name) => (
        params && params[name] !== undefined ? String(params[name]) : ''
      ))
    }

    function translator(raw) {
      return (key, params) => {
        if (typeof raw === 'function') {
          let value
          try { value = raw(key, params) } catch (error) { value = undefined }
          if (typeof value === 'string' && value !== key) return value
        }
        return translate(zh, key, params)
      }
    }

    /* ------------------------------------------------------------------ */
    /* Pure view helpers. None of these perform accounting.               */
    /* ------------------------------------------------------------------ */

    function bigintOf(raw) {
      return typeof raw === 'bigint' ? raw : BigInt(String(raw === undefined || raw === null ? 0 : raw))
    }

    function groupThousands(digits) {
      return String(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    }

    /**
     * Money is still accumulated in exact integer nano-CNY by the host. The
     * visible amount is rounded half-up to exactly four decimal places at the
     * very last moment; that display rounding never flows back into a total.
     * 0.0001 CNY = 100,000 nano-CNY, so add half a display unit before division.
     */
    function splitDisplay(raw) {
      const value = bigintOf(raw)
      const safe = value < 0n ? 0n : value
      const rounded = (safe + 50_000n) / 100_000n
      return {
        whole: (rounded / 10_000n).toString(),
        frac: (rounded % 10_000n).toString().padStart(4, '0'),
      }
    }

    /** Format a CNY amount with exactly four decimal places. */
    function money(raw) {
      const { whole, frac } = splitDisplay(raw)
      return '¥' + groupThousands(whole) + '.' + frac
    }

    function rangeMoney(low, high) {
      if (String(low) === String(high)) return money(low)
      return money(low) + ' – ' + money(high)
    }

    function fmtCount(raw) {
      return groupThousands(String(raw === undefined || raw === null ? 0 : raw))
    }

    function perMillion(rateNanoPerToken) {
      // nano/token × 1,000,000 tokens = nano per million tokens.
      return money(bigintOf(rateNanoPerToken) * 1_000_000n)
    }

    function rateRange(off, peak) {
      if (String(off) === String(peak)) return perMillion(off)
      return perMillion(off) + '–' + perMillion(peak)
    }

    function beijingDate(at) {
      return new Date(at + BEIJING_OFFSET)
    }

    function clockOf(at) {
      if (typeof at !== 'number' || !Number.isFinite(at)) return ''
      const d = beijingDate(at)
      return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]
        .map(value => String(value).padStart(2, '0')).join(':')
    }

    function dayTimeOf(at) {
      if (typeof at !== 'number' || !Number.isFinite(at)) return ''
      const d = beijingDate(at)
      return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0') + ' ' + clockOf(at).slice(0, 5)
    }

    function modelDisplay(model, price) {
      if (typeof model !== 'string' || model === '') return null
      const entry = price && price.models ? price.models[model] : null
      return entry && typeof entry.label === 'string' ? entry.label : model
    }

    function issueText(call, t) {
      const key = 'issue.' + (call && call.issue ? call.issue : 'generic')
      const value = t(key)
      return value === key ? t('issue.generic') : value
    }

    function tierKeyOf(view) {
      const recent = view && Array.isArray(view.recent) ? view.recent : []
      const last = recent.length > 0 ? recent[recent.length - 1] : null
      if (last === null) return 'idle'
      if (last.pricing === 'unpriced') return 'unpriced'
      if (last.pricing === 'range') return 'range'
      return last.tier === 'peak' ? 'peak' : 'offpeak'
    }

    function tierLabelOf(key, t) {
      if (key === 'idle') return t('tier.idle')
      if (key === 'peak') return t('tier.peak')
      if (key === 'offpeak') return t('tier.offpeak')
      if (key === 'range') return t('tier.range')
      return t('tier.unpriced')
    }

    function tierTitleOf(key, t) {
      if (key === 'idle') return t('tier.idleTitle')
      if (key === 'peak') return t('tier.peakTitle')
      if (key === 'offpeak') return t('tier.offTitle')
      if (key === 'range') return t('tier.rangeTitle')
      return t('tier.unpricedTitle')
    }

    function rowAmountText(row, t) {
      if (row.pricedCalls > 0) {
        return row.costLowNano === row.costHighNano
          ? money(row.costLowNano)
          : rangeMoney(row.costLowNano, row.costHighNano)
      }
      if (row.calls > 0) return t('common.unpriced')
      return money('0')
    }

    function turnKeyOf(row) {
      return row && row.turn !== null && row.turn !== undefined ? String(row.turn) : 'session'
    }

    function modelLine(row, price) {
      if (!Array.isArray(row.models) || row.models.length === 0) return ''
      return row.models.map(raw => {
        const slash = String(raw).lastIndexOf('/')
        const tail = slash >= 0 ? String(raw).slice(slash + 1) : String(raw)
        return modelDisplay(tail, price) || raw
      }).join(' · ')
    }

    /** Validate the host's public price-sync status without trusting shape. */
    function isRateStatus(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false
      const book = value.catalog
      return Boolean(
        book && typeof book === 'object' && typeof book.version === 'string' &&
        Number.isFinite(book.effectiveFrom) && book.models && typeof book.models === 'object' &&
        Array.isArray(value.timeline))
    }

    /**
     * The rate that applied to a receipt at its arrival time. Later official
     * price changes append new snapshots; they never retroactively change an
     * older receipt's displayed rate. Falls back to the projection's catalog.
     */
    function priceAtTime(timeline, fallback, at) {
      if (Array.isArray(timeline) && Number.isFinite(at)) {
        for (let index = timeline.length - 1; index >= 0; index -= 1) {
          const book = timeline[index]
          if (book && Number.isFinite(book.effectiveFrom) && book.effectiveFrom <= at &&
            book.models && typeof book.models === 'object') return book
        }
      }
      return fallback || {}
    }

    function syncDisplay(feed, t) {
      const data = feed && isRateStatus(feed.data) ? feed.data : null
      if (data) {
        if (data.checking || data.state === 'checking') {
          return { state: 'checking', text: t('rate.syncChecking'), title: t('rate.syncCheckingTitle') }
        }
        if (data.state === 'error' || data.error) {
          let title = t('rate.syncErrorTitle', { reason: data.error || 'unknown' })
          if (Number.isFinite(data.checkedAt)) title += ' ' + t('rate.syncLastGood', { time: dayTimeOf(data.checkedAt) })
          return { state: 'error', text: t('rate.syncError'), title }
        }
        if (data.state === 'live' && Number.isFinite(data.checkedAt)) {
          let title = t('rate.syncLiveTitle')
          if (data.storageError) title += ' ' + t('rate.syncStorageTitle')
          return { state: 'live', text: t('rate.syncLive', { time: dayTimeOf(data.checkedAt) }), title }
        }
        return { state: 'pending', text: t('rate.syncPending'), title: t('rate.syncCheckingTitle') }
      }
      if (feed && feed.unreachable) {
        return { state: 'unreachable', text: t('rate.syncUnavailable'), title: t('rate.syncUnavailableTitle') }
      }
      return { state: 'pending', text: t('rate.syncPending'), title: t('rate.syncCheckingTitle') }
    }

    /**
     * UI-only subscription to the same-origin host status route. It is active
     * only while the ledger is mounted (open), never calls a model, and never
     * computes or commits a price. A manual check simply asks the host to
     * revalidate the official page immediately.
     */
    function useRateFeed(enabled) {
      const [feed, setFeed] = useState({ data: null, unreachable: false, queried: false })
      const [refreshToken, setRefreshToken] = useState(0)
      const [refreshing, setRefreshing] = useState(false)
      const forceNext = useRef(false)
      useEffect(() => {
        if (!enabled) return undefined
        let alive = true
        let timer = null
        let controller = null
        const forced = Boolean(forceNext.current)
        forceNext.current = false
        const arm = (fn, ms) => {
          if (alive) timer = setTimeout(fn, ms)
        }
        async function tick(askHost, forceNow) {
          if (!alive) return
          if (typeof AbortController === 'function') controller = new AbortController()
          let delay = RATE_POLL_RETRY_MS
          try {
            const query = askHost ? (forceNow ? '?refresh=1&force=1' : '?refresh=1') : ''
            const response = await fetch(RATE_STATUS_PATH + query, {
              method: 'GET',
              credentials: 'same-origin',
              cache: 'no-store',
              headers: { accept: 'application/json' },
              signal: controller ? controller.signal : undefined,
            })
            if (!response.ok) throw new Error('http-' + response.status)
            const data = await response.json()
            if (!isRateStatus(data)) throw new Error('invalid-status')
            if (!alive) return
            setFeed({ data, unreachable: false, queried: true })
            setRefreshing(false)
            delay = data.checking ? RATE_POLL_BUSY_MS : RATE_POLL_LIVE_MS
          } catch (error) {
            if (!alive) return
            setFeed(previous => ({ ...previous, unreachable: true, queried: true }))
            setRefreshing(false)
            delay = RATE_POLL_RETRY_MS
          }
          arm(() => { void tick(false, false) }, delay)
        }
        void tick(true, forced)
        return () => {
          alive = false
          if (timer !== null) clearTimeout(timer)
          if (controller) controller.abort()
        }
      }, [enabled, refreshToken])
      const refresh = useCallback(() => {
        forceNext.current = true
        setRefreshing(true)
        setRefreshToken(value => value + 1)
      }, [])
      const checking = Boolean(feed.data && (feed.data.checking || feed.data.state === 'checking'))
      return { feed, refresh, refreshing: refreshing || checking || !feed.queried }
    }

    /* ------------------------------------------------------------------ */
    /* Local display preferences and the read-only session overview feed.  */
    /* Both live entirely in this browser; neither is sent to a model.     */
    /* ------------------------------------------------------------------ */

    function clampFontSize(raw) {
      if (raw === null || raw === undefined || raw === '') return FONT_SIZE_DEFAULT
      const numeric = Number(raw)
      if (!Number.isFinite(numeric)) return FONT_SIZE_DEFAULT
      const clamped = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, numeric))
      return Math.round(clamped / FONT_SIZE_STEP) * FONT_SIZE_STEP
    }

    function fontSizeLabel(raw) {
      return clampFontSize(raw).toFixed(1).replace(/\.0$/, '') + 'px'
    }

    function readFontPreference(storage) {
      try {
        const source = storage || (typeof localStorage !== 'undefined' ? localStorage : null)
        return clampFontSize(source ? source.getItem(FONT_STORAGE_KEY) : null)
      } catch (error) {
        return FONT_SIZE_DEFAULT
      }
    }

    function saveFontPreference(raw, storage) {
      const next = clampFontSize(raw)
      try {
        const target = storage || (typeof localStorage !== 'undefined' ? localStorage : null)
        if (target) target.setItem(FONT_STORAGE_KEY, String(next))
      } catch (error) {
        // Storage can be unavailable in hardened webviews; the slider still works in memory.
      }
      return next
    }

    function useFontPreference() {
      const [fontSize, setFontState] = useState(() => readFontPreference())
      const setFontSize = useCallback(value => {
        const next = saveFontPreference(value)
        setFontState(next)
      }, [])
      return [fontSize, setFontSize]
    }

    function isNanoString(value) {
      return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value)
    }

    /** Validate the host's compact accounting-only session roll-up. */
    function isSessionOverview(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
        value.schema !== 1 || !Number.isFinite(value.generatedAt) || !Array.isArray(value.sessions)) return false
      return value.sessions.every(row => Boolean(
        row && typeof row === 'object' && typeof row.id === 'string' && row.id.length > 0 &&
        isNanoString(row.costLowNano) && isNanoString(row.costHighNano) &&
        Number.isFinite(row.pricedCalls) && row.pricedCalls >= 0 &&
        Number.isFinite(row.unpricedCalls) && row.unpricedCalls >= 0 &&
        Number.isFinite(row.gaps) && row.gaps >= 0 &&
        Number.isFinite(row.totalTokens) && row.totalTokens >= 0 &&
        (row.firstAt === null || Number.isFinite(row.firstAt)) &&
        (row.lastAt === null || Number.isFinite(row.lastAt)) &&
        Array.isArray(row.trend) && row.trend.length <= SESSION_SPARK_POINTS &&
        row.trend.every(point => Boolean(
          point && Number.isFinite(point.at) && isNanoString(point.low) && isNanoString(point.high)
        ))
      ))
    }

    const overviewStore = {
      snapshot: { data: null, queried: false, unreachable: false },
      listeners: new Set(),
      inFlight: null,
      timer: null,
      onVisibility: null,
    }

    function emitOverview() {
      for (const listener of Array.from(overviewStore.listeners)) {
        try { listener(overviewStore.snapshot) } catch (error) { /* one row must not starve the rest */ }
      }
    }

    /**
     * One shared, read-only request path for every sidebar cost column and the
     * ledger. Credentials stay same-origin; no session ids or titles are sent
     * to any third party and no model is invoked.
     */
    function refreshSessionOverview(force) {
      if (overviewStore.inFlight) return overviewStore.inFlight
      let controller = null
      let abortTimer = null
      if (typeof AbortController === 'function') controller = new AbortController()
      if (controller) abortTimer = setTimeout(() => {
        try { controller.abort() } catch (error) { /* timeout is best effort */ }
      }, 12_000)
      const work = (async () => {
        try {
          const query = force ? '?refresh=1' : ''
          const response = await fetch(SESSION_STATUS_PATH + query, {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: { accept: 'application/json' },
            signal: controller ? controller.signal : undefined,
          })
          if (!response.ok) throw new Error('http-' + response.status)
          const data = await response.json()
          if (!isSessionOverview(data)) throw new Error('invalid-overview')
          overviewStore.snapshot = { data, queried: true, unreachable: false }
        } catch (error) {
          overviewStore.snapshot = { ...overviewStore.snapshot, queried: true, unreachable: true }
        } finally {
          if (abortTimer !== null) clearTimeout(abortTimer)
          overviewStore.inFlight = null
          emitOverview()
        }
      })()
      overviewStore.inFlight = work
      return work
    }

    function startOverviewPolling() {
      if (overviewStore.timer !== null) return
      void refreshSessionOverview(false)
      overviewStore.timer = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
          void refreshSessionOverview(false)
        }
      }, SESSION_POLL_MS)
      if (typeof document !== 'undefined') {
        overviewStore.onVisibility = () => {
          if (document.visibilityState === 'visible') void refreshSessionOverview(false)
        }
        document.addEventListener('visibilitychange', overviewStore.onVisibility)
      }
    }

    function stopOverviewPolling() {
      if (overviewStore.listeners.size > 0) return
      if (overviewStore.timer !== null) clearInterval(overviewStore.timer)
      overviewStore.timer = null
      if (overviewStore.onVisibility && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', overviewStore.onVisibility)
      }
      overviewStore.onVisibility = null
    }

    /** Subscribe to one shared snapshot; many mounted rows still mean one poller. */
    function useSessionOverviewFeed() {
      const [snapshot, setSnapshot] = useState(overviewStore.snapshot)
      useEffect(() => {
        let alive = true
        const listener = next => { if (alive) setSnapshot(next) }
        overviewStore.listeners.add(listener)
        startOverviewPolling()
        return () => {
          alive = false
          overviewStore.listeners.delete(listener)
          stopOverviewPolling()
        }
      }, [])
      return snapshot
    }

    function compareOverviewExpensive(a, b) {
      const aHigh = bigintOf(a.costHighNano), bHigh = bigintOf(b.costHighNano)
      if (aHigh !== bHigh) return aHigh > bHigh ? -1 : 1
      const aLow = bigintOf(a.costLowNano), bLow = bigintOf(b.costLowNano)
      if (aLow !== bLow) return aLow > bLow ? -1 : 1
      const aAt = Number.isFinite(a.lastAt) ? a.lastAt : 0
      const bAt = Number.isFinite(b.lastAt) ? b.lastAt : 0
      if (aAt !== bAt) return bAt - aAt
      return String(a.id).localeCompare(String(b.id))
    }

    /** Pure view ordering. `expensive` is the default; costs never become Numbers. */
    function sortSessionRows(rows, mode) {
      const list = Array.isArray(rows) ? rows.slice() : []
      if (mode === 'recent') {
        return list.sort((a, b) => {
          const aAt = Number.isFinite(a.lastAt) ? a.lastAt : 0
          const bAt = Number.isFinite(b.lastAt) ? b.lastAt : 0
          if (aAt !== bAt) return bAt - aAt
          const aHigh = bigintOf(a.costHighNano), bHigh = bigintOf(b.costHighNano)
          if (aHigh !== bHigh) return aHigh > bHigh ? -1 : 1
          return String(a.id).localeCompare(String(b.id))
        })
      }
      return list.sort(compareOverviewExpensive)
    }

    function summarizeSessions(rows) {
      let low = 0n, high = 0n
      for (const row of (Array.isArray(rows) ? rows : [])) {
        if (!(Number(row.pricedCalls) > 0)) continue
        low += bigintOf(row.costLowNano)
        high += bigintOf(row.costHighNano)
      }
      return { low: low.toString(), high: high.toString() }
    }

    /** Geometry for the small per-turn cost chart. High bound is display-only. */
    function trendGeometry(points, width = 132, height = 36) {
      const usable = (Array.isArray(points) ? points : [])
        .filter(point => point && isNanoString(point.high))
        .slice(-SESSION_SPARK_POINTS)
      if (usable.length === 0) return null
      const values = usable.map(point => {
        const value = bigintOf(point.high)
        return value > 0n ? value : 0n
      })
      const max = values.reduce((largest, value) => value > largest ? value : largest, 0n)
      const padX = 4, padTop = 5, padBottom = 4
      const plotHeight = height - padTop - padBottom
      const baseline = height - padBottom
      const coords = values.map((value, index) => {
        const x = values.length === 1
          ? width / 2
          : padX + (width - padX * 2) * index / (values.length - 1)
        const ratio = max > 0n ? Number((value * 10000n) / max) / 10000 : 0
        return [x, baseline - ratio * plotHeight]
      })
      const formatted = coords.map(([x, y]) => [Number(x.toFixed(2)), Number(y.toFixed(2))])
      const line = formatted.map(([x, y], index) => (index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + y.toFixed(2)).join(' ')
      const last = formatted[formatted.length - 1]
      const area = formatted.length > 1
        ? line + ' L' + last[0].toFixed(2) + ' ' + baseline + ' L' + formatted[0][0].toFixed(2) + ' ' + baseline + ' Z'
        : null
      return { line, area, baseline, points: formatted, last }
    }

    function trendPointsFromTurns(turns) {
      return (Array.isArray(turns) ? turns : [])
        .filter(row => row && row.turn !== null && row.turn !== undefined &&
          Number(row.pricedCalls) > 0 && (Number.isFinite(row.lastAt) || Number.isFinite(row.firstAt)))
        .slice(0, SESSION_SPARK_POINTS)
        .reverse()
        .map(row => ({
          at: Number.isFinite(row.lastAt) ? row.lastAt : row.firstAt,
          low: String(row.costLowNano || '0'),
          high: String(row.costHighNano || '0'),
        }))
    }

    function sessionDisplayName(row, catalog, t) {
      const id = String(row.id)
      const summary = catalog && catalog.byId ? catalog.byId[id] : null
      const title = summary && (summary.displayTitle || summary.title)
      if (typeof title === 'string' && title.trim()) return title.trim()
      const short = id.length > 18 ? '…' + id.slice(-8) : id
      return t('overview.untitled', { short })
    }

    function sessionCostText(row, t) {
      if (Number(row.pricedCalls) > 0) {
        return bigintOf(row.costLowNano) === bigintOf(row.costHighNano)
          ? money(row.costLowNano)
          : rangeMoney(row.costLowNano, row.costHighNano)
      }
      if (Number(row.unpricedCalls) > 0) return t('common.unpriced')
      return t('session.noReceipt')
    }

    /* ------------------------------------------------------------------ */
    /* Style: quiet statement-like ledger inside native DSH chrome. */
    /* ------------------------------------------------------------------ */

    const CSS = `
.yp-dock,.yp-stamp,.yp-deck{
  --yp-fs:12.5px;
  --yp-ink:#1a2a29;
  --yp-soft:#485957;
  --yp-muted:#667572;
  --yp-faint:#87928f;
  --yp-gold:#a8481a;
  --yp-gold-rgb:168,72,26;
  --yp-aqua:#087e74;
  --yp-aqua-rgb:8,126,116;
  --yp-rose:#b33f5c;
  --yp-rose-rgb:179,63,92;
  --yp-surface:#f8f3e9;
  --yp-card:rgba(255,255,255,.58);
  --yp-deep:rgba(255,255,255,.72);
  --yp-hair:rgba(26,42,41,.09);
  --yp-line:rgba(26,42,41,.14);
  --yp-row-hover:rgba(26,42,41,.045);
  --yp-ok:#1d7658;
  --yp-warn:#995014;
  --yp-warn-rgb:153,80,20;
  --yp-seg-cache:linear-gradient(90deg,#087e74,#3dbbae);
  --yp-seg-input:linear-gradient(90deg,#b1591f,#eba756);
  --yp-seg-output:linear-gradient(90deg,#a93c59,#e68ba0);
  --yp-shadow:0 28px 80px rgba(48,33,13,.20),0 3px 12px rgba(48,33,13,.10),0 0 0 1px rgba(48,33,13,.05);
  --yp-mono:var(--dsw-font-mono,ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,monospace);
  --yp-sans:var(--dsw-font-family,ui-sans-serif,system-ui,"Segoe UI","PingFang SC","Noto Sans SC",sans-serif);
  --yp-serif:"Palatino Linotype","Iowan Old Style","Songti SC","Noto Serif SC",Georgia,serif;
}
[data-ds-dark-theme] .yp-dock,[data-ds-dark-theme] .yp-stamp,[data-ds-dark-theme] .yp-deck{
  --yp-ink:#f1ecdf;
  --yp-soft:#c3cdc8;
  --yp-muted:#97a7a3;
  --yp-faint:#71827f;
  --yp-gold:#ffb65c;
  --yp-gold-rgb:255,182,92;
  --yp-aqua:#5de7d2;
  --yp-aqua-rgb:93,231,210;
  --yp-rose:#ff8e9c;
  --yp-rose-rgb:255,142,156;
  --yp-surface:#0d1419;
  --yp-card:rgba(255,255,255,.045);
  --yp-deep:rgba(8,14,19,.75);
  --yp-hair:rgba(255,243,214,.085);
  --yp-line:rgba(255,243,214,.14);
  --yp-row-hover:rgba(255,255,255,.052);
  --yp-ok:#73d9ac;
  --yp-warn:#ffb65c;
  --yp-warn-rgb:255,182,92;
  --yp-seg-cache:linear-gradient(90deg,#168d86,#6feeD9);
  --yp-seg-input:linear-gradient(90deg,#d27c31,#ffd18e);
  --yp-seg-output:linear-gradient(90deg,#c24c6e,#ff9db3);
  --yp-shadow:0 30px 100px rgba(0,0,0,.62),0 4px 18px rgba(0,0,0,.38),0 0 0 1px rgba(255,244,220,.06);
}
.yp-dock{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0;max-width:100%;font-family:var(--yp-sans);line-height:1.25;color:var(--yp-ink)}
.yp-dock *,.yp-stamp *,.yp-deck *{box-sizing:border-box}
.yp-pill{
  position:relative;display:inline-flex;align-items:center;gap:5px;height:26px;max-width:100%;
  margin:0;padding:0 5px;border-radius:8px;border:1px solid transparent;
  background:transparent;color:var(--yp-muted);font:inherit;font-size:calc(var(--yp-fs) * .92);line-height:1;
  cursor:pointer;white-space:nowrap;box-shadow:none;
  transition:border-color .16s ease,background-color .16s ease,color .16s ease;
  -webkit-tap-highlight-color:transparent;
}
.yp-pill:hover{border-color:var(--yp-hair);background:var(--yp-row-hover);color:var(--yp-soft)}
.yp-pill[aria-expanded="true"]{border-color:var(--yp-hair);background:var(--yp-row-hover);color:var(--yp-ink)}
.yp-pill:focus-visible,.yp-close:focus-visible,.yp-turn-head:focus-visible,.yp-showall:focus-visible,.yp-deck summary:focus-visible,.yp-deck a:focus-visible,.yp-sync-refresh:focus-visible{outline:2px solid var(--yp-aqua);outline-offset:2px}
.yp-orb{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:0;color:var(--yp-muted);background:transparent;flex:none}
.yp-mark{display:block;width:13px;height:13px}
.yp-kicker{font-family:var(--yp-sans);font-weight:500;font-size:calc(var(--yp-fs) * .88);letter-spacing:.02em;color:var(--yp-muted)}
.yp-rule{display:inline-block;width:1px;height:10px;background:var(--yp-hair);flex:none}
.yp-total{font-family:var(--yp-mono);font-weight:500;font-size:calc(var(--yp-fs) * .92);letter-spacing:-.015em;color:var(--yp-soft)}
.yp-pill[aria-expanded="true"] .yp-total{color:var(--yp-ink)}
.yp-dock-turn{font-size:calc(var(--yp-fs) * .84);color:var(--yp-muted);font-family:var(--yp-mono)}
.yp-dock-tier{display:inline-flex;align-items:center;gap:4px;font-size:calc(var(--yp-fs) * .8);color:var(--yp-muted);padding:0;border-radius:0;background:transparent;border:0}
.yp-dock-tier>i{width:4px;height:4px;border-radius:50%;background:var(--yp-faint);display:block;box-shadow:none}
.yp-dock-tier[data-tier="peak"]{color:var(--yp-muted);background:transparent}
.yp-dock-tier[data-tier="peak"]>i{background:var(--yp-gold);box-shadow:none}
.yp-dock-tier[data-tier="range"]{color:var(--yp-muted);background:transparent}
.yp-dock-tier[data-tier="range"]>i{background:transparent;border:1px solid var(--yp-faint);box-shadow:none}
.yp-dock-tier[data-tier="unpriced"]{color:var(--yp-muted);background:transparent}
.yp-dock-tier[data-tier="unpriced"]>i{background:var(--yp-warn);box-shadow:none}
.yp-dock-tier[data-tier="idle"]{color:var(--yp-faint);background:transparent}
.yp-dock-tier[data-tier="idle"]>i{background:var(--yp-faint);box-shadow:none}
.yp-wave{width:72px;height:23px;flex:none;overflow:visible}
.yp-wave-area{fill:var(--yp-gold);opacity:.12}
.yp-wave-line{fill:none;stroke:var(--yp-gold);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.yp-wave-dot{fill:var(--yp-aqua);stroke:var(--yp-surface);stroke-width:1.3}
.yp-gap-badge{display:inline-flex;align-items:center;gap:4px;font-size:calc(var(--yp-fs) * .8);font-weight:500;color:var(--yp-warn);background:transparent;border:0;border-radius:0;padding:0 1px 0 0}
.yp-gap-glyph{display:inline-block;width:6px;height:6px;border:1px solid var(--yp-warn);border-radius:50%;position:relative}
.yp-gap-glyph::after{content:"";position:absolute;left:1.4px;top:-3px;width:1px;height:3px;background:var(--yp-warn)}
.yp-unpriced-extra{color:var(--yp-muted);font-size:calc(var(--yp-fs) * .8)}
.yp-chev{width:11px;height:11px;flex:none;color:var(--yp-faint);opacity:.7;transition:transform .18s ease,color .18s ease}
.yp-pill:hover .yp-chev{color:var(--yp-muted);opacity:1}
.yp-pill[aria-expanded="true"] .yp-chev{transform:rotate(180deg);color:var(--yp-muted);opacity:1}

.yp-deck{
  --yp-fs:12.5px;
  --yp-ink:#1b2322;
  --yp-soft:#3f4a47;
  --yp-muted:#5f6b67;
  --yp-faint:#66726e;
  --yp-gold:#53635f;
  --yp-gold-rgb:83,99,95;
  --yp-aqua:#53635f;
  --yp-aqua-rgb:83,99,95;
  --yp-rose:#72807c;
  --yp-rose-rgb:114,128,124;
  --yp-surface:#fbfbf9;
  --yp-card:rgba(26,37,34,.028);
  --yp-deep:#f3f4f1;
  --yp-hair:rgba(26,37,34,.08);
  --yp-line:rgba(26,37,34,.14);
  --yp-row-hover:rgba(26,37,34,.04);
  --yp-ok:#617c72;
  --yp-warn:#8b5c28;
  --yp-warn-rgb:139,92,40;
  --yp-seg-cache:#b7c2bd;
  --yp-seg-input:#869792;
  --yp-seg-output:#4d625c;
  --yp-focus:#087c70;
  --yp-elev:0 18px 48px rgba(25,31,29,.15),0 2px 8px rgba(25,31,29,.07);
  position:fixed;inset:auto;margin:0;padding:0;border:1px solid var(--yp-line);border-radius:16px;
  width:min(620px,calc(100vw - 16px));max-height:min(760px,calc(100vh - 16px));overflow-y:auto;overflow-x:hidden;
  background:var(--yp-surface);
  color:var(--yp-ink);font-family:var(--yp-sans);font-size:var(--yp-fs,12.5px);line-height:1.5;text-align:left;
  box-shadow:var(--yp-elev);overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--yp-line) transparent;
  -webkit-font-smoothing:antialiased;
}
[data-ds-dark-theme] .yp-deck{
  --yp-ink:#e8edeb;
  --yp-soft:#bdc7c2;
  --yp-muted:#96a29e;
  --yp-faint:#7e8b87;
  --yp-gold:#aebdb8;
  --yp-gold-rgb:174,189,184;
  --yp-aqua:#aebdb8;
  --yp-aqua-rgb:174,189,184;
  --yp-rose:#96a39f;
  --yp-rose-rgb:150,163,159;
  --yp-surface:#151a1d;
  --yp-card:rgba(231,241,237,.028);
  --yp-deep:#1a2023;
  --yp-hair:rgba(231,241,237,.075);
  --yp-line:rgba(231,241,237,.12);
  --yp-row-hover:rgba(231,241,237,.045);
  --yp-ok:#89ad9d;
  --yp-warn:#d3a264;
  --yp-warn-rgb:211,162,100;
  --yp-seg-cache:#5e716b;
  --yp-seg-input:#899b95;
  --yp-seg-output:#c7d1cc;
  --yp-focus:#6ac6b8;
  --yp-elev:0 20px 56px rgba(0,0,0,.48),0 2px 8px rgba(0,0,0,.26);
}
.yp-deck:popover-open{display:block}
.yp-deck::backdrop{background:transparent}
.yp-deck::-webkit-scrollbar{width:8px}
.yp-deck::-webkit-scrollbar-thumb{background:var(--yp-line);border-radius:99px;border:2px solid transparent;background-clip:padding-box}
.yp-deck-fore{position:relative;z-index:1}
.yp-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 18px 0}
.yp-brand{display:flex;align-items:center;gap:6px;min-width:0}
.yp-brand-seal{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border:0;border-radius:0;color:var(--yp-muted);background:transparent;box-shadow:none;flex:none}
.yp-brand-seal .yp-mark{width:14px;height:14px}
.yp-brand-text{display:flex;align-items:baseline;min-width:0}
.yp-brand-name{display:flex;align-items:baseline;gap:6px;font-family:var(--yp-sans);font-size:var(--yp-fs);font-weight:600;letter-spacing:.03em;line-height:1.2;color:var(--yp-soft)}
.yp-brand-latin{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .64);font-weight:400;letter-spacing:.12em;color:var(--yp-faint)}
.yp-head-tools{display:flex;align-items:center;gap:8px;flex:none}
.yp-live{display:inline-flex;align-items:center;gap:5px;font-size:calc(var(--yp-fs) * .8);color:var(--yp-muted);white-space:nowrap}
.yp-live>i{width:4px;height:4px;border-radius:50%;background:var(--yp-faint);display:block}
.yp-close{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;margin:0;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--yp-faint);cursor:pointer;transition:background-color .15s ease,color .15s ease}
.yp-close:hover{background:var(--yp-row-hover);border-color:transparent;color:var(--yp-ink);transform:none}
.yp-close svg{width:12px;height:12px;display:block}
.yp-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:10px 18px;padding:15px 18px 15px}
.yp-eyebrow{margin:0 0 4px;font-size:calc(var(--yp-fs) * .8);font-weight:500;letter-spacing:0;color:var(--yp-muted);text-transform:none}
.yp-hero-money{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 4px;min-height:44px;font-family:var(--yp-mono);font-size:clamp(calc(var(--yp-fs) * 2.4),5.6vw,calc(var(--yp-fs) * 2.88));font-weight:500;letter-spacing:-.035em;line-height:1.22;color:var(--yp-ink);margin:0 0 8px}
.yp-hero-money.yp-hero-placeholder{font-size:calc(var(--yp-fs) * 1.76);font-weight:500;letter-spacing:-.01em;color:var(--yp-muted);min-height:44px;align-items:center;padding:0}
.yp-hero-approx{font-family:var(--yp-sans);font-size:.55em;font-weight:400;letter-spacing:0;color:var(--yp-muted);margin-right:2px}
.yp-hero-dash{font-size:.6em;font-weight:400;color:var(--yp-faint);padding:0 2px;letter-spacing:-.02em}
.yp-exact{display:inline-flex;align-items:baseline;white-space:nowrap}
.yp-exact .yp-cur{font-size:.58em;font-weight:500;color:var(--yp-muted);margin-right:2px;letter-spacing:0}
.yp-exact .yp-whole{letter-spacing:-.035em}
.yp-exact .yp-dot{opacity:.55}
.yp-exact .yp-frac-main{opacity:.86}
.yp-hero-meta{display:flex;align-items:center;flex-wrap:wrap;gap:2px 0;color:var(--yp-muted);font-size:calc(var(--yp-fs) * .84)}
.yp-chip{display:inline-flex;align-items:center;gap:3px;font-size:calc(var(--yp-fs) * .84);line-height:1.55;color:var(--yp-muted);background:transparent;border:0;border-radius:0;padding:0;white-space:nowrap}
.yp-chip + .yp-chip::before{content:"·";margin:0 6px;color:var(--yp-faint)}
.yp-chip strong{font-family:var(--yp-mono);font-weight:500;color:var(--yp-soft)}
.yp-chip svg{width:11px;height:11px;flex:none}
.yp-chip-saved{color:var(--yp-muted);border:0;background:transparent}
.yp-chip-warn{color:var(--yp-warn);border:0;background:transparent}
.yp-rail{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:0;padding:0 18px;border-top:1px solid var(--yp-hair);border-bottom:1px solid var(--yp-hair)}
.yp-card{position:relative;min-width:0;border:0;background:transparent;border-radius:0;padding:13px 0;box-shadow:none}
.yp-card + .yp-card{border-left:1px solid var(--yp-hair);padding-left:16px;margin-left:16px}
.yp-card-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 9px;font-size:calc(var(--yp-fs) * .8);font-weight:500;letter-spacing:0;color:var(--yp-muted);text-transform:none}
.yp-spectrum{display:flex;height:4px;border-radius:999px;overflow:hidden;background:var(--yp-hair);margin:1px 0 11px;gap:0}
.yp-seg{display:block;height:100%;min-width:0}
.yp-seg[data-part="cache"]{background:var(--yp-seg-cache)}
.yp-seg[data-part="input"]{background:var(--yp-seg-input)}
.yp-seg[data-part="output"]{background:var(--yp-seg-output)}
.yp-seg[data-part="write"]{background:repeating-linear-gradient(135deg,var(--yp-faint) 0 2px,transparent 2px 4px);opacity:.55}
.yp-legend{display:flex;flex-direction:column;gap:6px}
.yp-legend-row{display:grid;grid-template-columns:5px minmax(0,1fr) auto;align-items:center;column-gap:6px;min-width:0}
.yp-legend-dot{width:4px;height:4px;border-radius:50%;display:block}
.yp-legend-dot[data-part="cache"]{background:var(--yp-seg-cache)}
.yp-legend-dot[data-part="input"]{background:var(--yp-seg-input)}
.yp-legend-dot[data-part="output"]{background:var(--yp-seg-output)}
.yp-legend-dot[data-part="write"]{background:transparent;border:1px solid var(--yp-faint)}
.yp-legend-name{font-size:calc(var(--yp-fs) * .84);line-height:1.4;color:var(--yp-soft);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.yp-legend-tokens{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .76);color:var(--yp-faint);line-height:1.4;white-space:nowrap}
.yp-legend-cost{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .84);font-weight:500;color:var(--yp-ink);text-align:right;white-space:nowrap;line-height:1.4}
.yp-legend-cost.yp-unpriced{color:var(--yp-warn);font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .8)}
.yp-card-note{font-size:calc(var(--yp-fs) * .76);line-height:1.55;color:var(--yp-faint);margin:10px 0 0}
.yp-tariff-top{display:flex;align-items:baseline;justify-content:space-between;gap:6px;margin-bottom:8px}
.yp-tariff-model{font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * 1.04);font-weight:600;letter-spacing:0;color:var(--yp-ink);line-height:1.35;min-width:0;overflow-wrap:anywhere}
.yp-badge{display:inline-flex;align-items:center;gap:4px;font-size:calc(var(--yp-fs) * .76);line-height:1.35;font-weight:400;letter-spacing:0;border-radius:0;padding:0;white-space:nowrap;flex:none;color:var(--yp-muted);background:transparent;border:0}
.yp-badge::before{content:"";width:4px;height:4px;border-radius:50%;background:var(--yp-faint);flex:none}
.yp-badge[data-tier="peak"]{color:var(--yp-muted);background:transparent;border-color:transparent}
.yp-badge[data-tier="peak"]::before{background:var(--yp-muted)}
.yp-badge[data-tier="range"]{color:var(--yp-muted);background:transparent;border-color:transparent}
.yp-badge[data-tier="range"]::before{background:transparent;border:1px solid var(--yp-faint)}
.yp-badge[data-tier="unpriced"]{color:var(--yp-warn);background:transparent;border-color:transparent}
.yp-badge[data-tier="unpriced"]::before{background:var(--yp-warn)}
.yp-badge[data-tier="idle"]{color:var(--yp-muted);background:transparent}
.yp-rates{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;margin:0 0 9px;padding:8px 0;border-top:1px solid var(--yp-hair);border-bottom:1px solid var(--yp-hair)}
.yp-rate{display:flex;flex-direction:column;gap:1px;padding:0 8px;border:0;border-radius:0;background:transparent;min-width:0}
.yp-rate:nth-child(1),.yp-rate:nth-child(3){padding-left:8px;background:transparent}
.yp-rate:nth-child(1){padding-left:0}
.yp-rate + .yp-rate{border-left:1px solid var(--yp-hair)}
.yp-rate-label{font-size:calc(var(--yp-fs) * .72);color:var(--yp-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.yp-rate-value{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .96);font-weight:500;letter-spacing:-.025em;color:var(--yp-ink);line-height:1.45;white-space:nowrap}
.yp-rate-value.yp-rate-value-range{font-size:calc(var(--yp-fs) * .76);letter-spacing:-.015em;line-height:1.8;white-space:normal;overflow-wrap:anywhere}
.yp-rate-unit{font-size:calc(var(--yp-fs) * .68);color:var(--yp-faint);line-height:1.4;white-space:nowrap}
.yp-tariff-rule{font-size:calc(var(--yp-fs) * .76);line-height:1.6;color:var(--yp-muted);margin:0}
.yp-tariff-rule + .yp-tariff-rule{margin-top:1px;color:var(--yp-faint)}
.yp-tariff-issue{font-size:calc(var(--yp-fs) * .8);line-height:1.55;color:var(--yp-warn);margin:8px 0 0}
.yp-tariff-source{display:inline-flex;font-size:calc(var(--yp-fs) * .76);color:var(--yp-soft);text-decoration:none;border-bottom:1px solid var(--yp-hair);line-height:1.45}
.yp-tariff-source:hover{color:var(--yp-ink);border-color:var(--yp-muted)}
.yp-tariff-links{display:flex;flex-wrap:wrap;align-items:center;gap:3px 8px;margin-top:7px}
.yp-sync{display:inline-flex;align-items:center;gap:4px;min-width:0;font-size:calc(var(--yp-fs) * .76);line-height:1.45;color:var(--yp-muted)}
.yp-sync>i{display:block;width:4px;height:4px;border-radius:50%;background:var(--yp-faint);flex:none}
.yp-sync[data-sync="live"]{color:var(--yp-muted)}
.yp-sync[data-sync="live"]>i{background:var(--yp-ok)}
.yp-sync[data-sync="error"],.yp-sync[data-sync="unreachable"]{color:var(--yp-warn)}
.yp-sync[data-sync="error"]>i,.yp-sync[data-sync="unreachable"]>i{background:var(--yp-warn)}
.yp-sync[data-sync="checking"]>i{background:var(--yp-soft)}
.yp-sync-refresh{margin:0 0 0 auto;padding:0;border:0;background:transparent;color:var(--yp-muted);font:inherit;font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .76);line-height:1.45;cursor:pointer;text-decoration:underline;text-decoration-color:var(--yp-line);text-underline-offset:2px;white-space:nowrap}
.yp-sync-refresh:hover:not(:disabled){color:var(--yp-ink);text-decoration-color:var(--yp-soft)}
.yp-sync-refresh:disabled{opacity:.48;cursor:default}
.yp-tariff-empty{font-size:calc(var(--yp-fs) * .88);line-height:1.55;color:var(--yp-muted);margin:4px 0 0}
.yp-notices{display:flex;flex-direction:column;gap:8px;padding:11px 18px 0}
.yp-okline{display:flex;align-items:flex-start;gap:6px;font-size:calc(var(--yp-fs) * .84);line-height:1.55;color:var(--yp-muted)}
.yp-okline svg{width:12px;height:12px;flex:none;margin-top:2px;color:var(--yp-faint)}
.yp-gapcard{display:flex;align-items:flex-start;gap:8px;padding:0;border:0;border-radius:0;background:transparent}
.yp-gap-icon{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:50%;border:1px solid rgba(var(--yp-warn-rgb),.55);color:var(--yp-warn);font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .8);font-weight:600;flex:none;margin-top:2px}
.yp-gap-body{min-width:0;flex:1}
.yp-gap-title{font-size:calc(var(--yp-fs) * .88);font-weight:600;line-height:1.5;color:var(--yp-warn);margin:0}
.yp-gap-desc{font-size:calc(var(--yp-fs) * .8);line-height:1.6;color:var(--yp-muted);margin:1px 0 0}
.yp-gap-tags{display:flex;flex-wrap:wrap;gap:3px 10px;margin-top:4px}
.yp-gap-tag{display:inline-flex;align-items:center;gap:3px;font-size:calc(var(--yp-fs) * .76);line-height:1.5;color:var(--yp-muted);background:transparent;border:0;border-radius:0;padding:0;cursor:help}
.yp-gap-tag b{font-family:var(--yp-mono);font-weight:500;color:var(--yp-warn)}
.yp-notice{padding:0 0 0 9px;border:0;border-left:1px solid rgba(var(--yp-warn-rgb),.45);border-radius:0;background:transparent;font-size:calc(var(--yp-fs) * .8);line-height:1.6;color:var(--yp-muted)}
.yp-notice b{display:block;color:var(--yp-warn);font-size:calc(var(--yp-fs) * .84);font-weight:500;margin-bottom:1px}
.yp-ledger{padding:15px 18px 0}
.yp-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin:0 0 5px}
.yp-section-title{font-family:var(--yp-sans);font-size:var(--yp-fs);font-weight:600;letter-spacing:0;color:var(--yp-soft);line-height:1.4}
.yp-section-note{font-size:calc(var(--yp-fs) * .76);color:var(--yp-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.yp-turns{border-top:1px solid var(--yp-hair)}
.yp-turn{border-bottom:1px solid var(--yp-hair)}
.yp-turn-head{display:flex;align-items:center;gap:8px;width:100%;margin:0;padding:9px 2px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;line-height:1.4;transition:background-color .15s ease}
.yp-turn-head:hover{background:var(--yp-row-hover)}
.yp-turn-no{display:inline-flex;align-items:center;justify-content:flex-start;min-width:21px;height:auto;padding:0;border:0;border-radius:0;flex:none;background:transparent;color:var(--yp-faint);font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .76);font-weight:400;letter-spacing:.03em}
.yp-turn-main{display:flex;flex-direction:column;gap:2px;flex:1;min-width:0}
.yp-turn-line{display:flex;align-items:center;gap:6px;min-width:0}
.yp-turn-title{font-size:calc(var(--yp-fs) * .92);font-weight:500;color:var(--yp-ink);white-space:nowrap}
.yp-turn-time{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .76);font-weight:400;color:var(--yp-faint);white-space:nowrap}
.yp-turn-bar{display:block;width:100%;max-width:150px;height:2px;border-radius:999px;background:var(--yp-hair);overflow:hidden}
.yp-turn-bar>i{display:block;height:100%;border-radius:inherit;background:var(--yp-faint);opacity:.65;min-width:0}
.yp-turn-sub{font-size:calc(var(--yp-fs) * .76);color:var(--yp-faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.yp-turn-amount{display:flex;flex-direction:column;align-items:flex-end;gap:1px;flex:none;max-width:44%}
.yp-turn-cost{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .84);font-weight:500;color:var(--yp-ink);white-space:nowrap;letter-spacing:-.015em}
.yp-turn-cost.yp-unpriced{font-family:var(--yp-sans);font-weight:500;color:var(--yp-warn);font-size:calc(var(--yp-fs) * .8)}
.yp-turn-caret{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:4px;color:var(--yp-faint);flex:none}
.yp-turn-caret svg{width:10px;height:10px;transition:transform .18s ease}
.yp-turn-head[aria-expanded="true"] .yp-turn-caret svg{transform:rotate(180deg);color:var(--yp-muted)}
.yp-calls{padding:0 0 8px 29px}
.yp-call-row{display:flex;align-items:flex-start;gap:6px;padding:6px 2px 6px 0;border-top:1px solid var(--yp-hair)}
.yp-call-pip{display:block;width:4px;height:4px;border-radius:50%;flex:none;margin-top:6px;background:var(--yp-faint)}
.yp-call-pip[data-tier="peak"]{background:var(--yp-faint)}
.yp-call-pip[data-tier="range"]{background:transparent;border:1px solid var(--yp-faint)}
.yp-call-pip[data-tier="unpriced"]{background:var(--yp-warn)}
.yp-call-body{flex:1;min-width:0}
.yp-call-headline{display:flex;align-items:center;flex-wrap:wrap;gap:2px 6px;min-width:0}
.yp-call-model{font-size:calc(var(--yp-fs) * .84);font-weight:500;color:var(--yp-soft);overflow-wrap:anywhere;line-height:1.45}
.yp-call-kind{font-size:calc(var(--yp-fs) * .72);color:var(--yp-faint);background:transparent;border:0;padding:0;border-radius:0;line-height:1.35;white-space:nowrap}
.yp-call-time{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .72);color:var(--yp-faint);white-space:nowrap}
.yp-call-provider{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .68);color:var(--yp-warn);white-space:nowrap}
.yp-call-detail{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .72);line-height:1.5;color:var(--yp-faint);margin-top:1px;overflow-wrap:anywhere}
.yp-call-cost{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .8);font-weight:500;color:var(--yp-soft);white-space:nowrap;flex:none;padding-top:2px;text-align:right}
.yp-call-cost.yp-unpriced{font-family:var(--yp-sans);font-weight:500;font-size:calc(var(--yp-fs) * .76);color:var(--yp-warn);cursor:help}
.yp-turn-more{font-size:calc(var(--yp-fs) * .76);line-height:1.55;color:var(--yp-faint);padding:1px 0 6px}
.yp-empty{padding:15px 4px 17px;text-align:center;border-top:1px solid var(--yp-hair)}
.yp-empty-title{font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .92);font-weight:500;color:var(--yp-soft);margin:0 0 2px}
.yp-empty-hint{font-size:calc(var(--yp-fs) * .8);color:var(--yp-faint);margin:0}
.yp-showall{display:flex;align-items:center;justify-content:center;gap:5px;width:auto;margin:8px auto 0;padding:3px 0;border:0;border-radius:4px;background:transparent;color:var(--yp-muted);font:inherit;font-size:calc(var(--yp-fs) * .8);cursor:pointer;transition:color .15s ease}
.yp-showall:hover{background:transparent;color:var(--yp-ink);text-decoration:underline;text-underline-offset:3px}
.yp-detail-note{font-size:calc(var(--yp-fs) * .72);line-height:1.55;color:var(--yp-faint);margin:0;padding:7px 0 0}
.yp-method{margin:10px 18px 0;border-top:1px solid var(--yp-hair);padding-top:1px}
.yp-method>summary{display:flex;align-items:center;justify-content:space-between;gap:10px;list-style:none;cursor:pointer;padding:9px 0;font-size:calc(var(--yp-fs) * .84);color:var(--yp-muted);line-height:1.5;border-radius:4px}
.yp-method>summary::-webkit-details-marker{display:none}
.yp-method>summary::after{content:"+";display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:4px;border:0;color:var(--yp-faint);font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .96);line-height:1;flex:none}
.yp-method[open]>summary::after{content:"−";color:var(--yp-muted);border:0}
.yp-method-body{padding:1px 0 9px;font-size:calc(var(--yp-fs) * .8);line-height:1.7;color:var(--yp-muted)}
.yp-method-body ul{margin:0 0 10px;padding-left:16px}
.yp-method-body li{margin:0 0 4px}
.yp-method-body li::marker{color:var(--yp-faint)}
.yp-method-price{margin:2px 0 10px;border:1px solid var(--yp-hair);border-radius:8px;overflow:hidden;background:var(--yp-card)}
.yp-method-price>summary{display:flex;align-items:center;justify-content:space-between;list-style:none;cursor:pointer;padding:7px 9px;font-size:calc(var(--yp-fs) * .8);font-weight:500;color:var(--yp-soft)}
.yp-method-price>summary::-webkit-details-marker{display:none}
.yp-method-price>summary::after{content:"↗";font-family:var(--yp-mono);color:var(--yp-muted);font-size:calc(var(--yp-fs) * .88)}
.yp-method-price[open]>summary::after{content:"↘"}
.yp-table-wrap{overflow-x:auto;border-top:1px solid var(--yp-hair)}
.yp-table{border-collapse:collapse;width:100%;min-width:495px;font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .76);line-height:1.5;color:var(--yp-soft)}
.yp-table th,.yp-table td{padding:5px 7px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--yp-hair)}
.yp-table thead th{font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .72);font-weight:500;color:var(--yp-faint);background:transparent}
.yp-table th:first-child,.yp-table td:first-child{text-align:left;font-family:var(--yp-sans);position:sticky;left:0;background:var(--yp-surface);z-index:1}
.yp-table thead th:first-child{background:var(--yp-surface)}
.yp-table tr:last-child td{border-bottom:0}
.yp-table .yp-group-start{border-left:1px solid var(--yp-hair)}
.yp-method-links{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}
.yp-method-links a{color:var(--yp-soft);text-decoration:none;border-bottom:1px solid var(--yp-hair);line-height:1.5}
.yp-method-links a:hover{color:var(--yp-ink);border-color:var(--yp-faint)}
.yp-method-links span{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .72);color:var(--yp-faint)}
.yp-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;padding:7px 18px 13px;font-size:calc(var(--yp-fs) * .72);line-height:1.6;letter-spacing:0;color:var(--yp-faint)}
.yp-foot>span:first-child{display:inline-flex;align-items:center;gap:5px}
.yp-foot .yp-mark{width:10px;height:10px;color:var(--yp-faint)}
.yp-foot>span:last-child{font-family:var(--yp-mono);letter-spacing:0}
.yp-deck a{transition:color .15s ease}
.yp-deck button:disabled{opacity:.5;cursor:default}
.yp-deck :is(button,summary,a):focus-visible{outline-color:var(--yp-focus)}

/* Quiet in-ledger navigation, overview and type-size controls. */
.yp-nav{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:5px 18px 0}
.yp-tabs{display:flex;align-items:center;gap:12px;min-width:0}
.yp-tab{margin:0;padding:4px 0 6px;border:0;border-bottom:1px solid transparent;border-radius:0;background:transparent;color:var(--yp-muted);font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .8);line-height:1.45;cursor:pointer;white-space:nowrap}
.yp-tab:hover{color:var(--yp-soft)}
.yp-tab[aria-selected="true"]{color:var(--yp-ink);border-bottom-color:var(--yp-soft)}
.yp-tab:focus-visible,.yp-sortbtn:focus-visible,.yp-ov-refresh:focus-visible,.yp-font-slider:focus-visible{outline:2px solid var(--yp-focus);outline-offset:2px}
.yp-font{display:inline-flex;align-items:center;gap:6px;margin-left:auto;color:var(--yp-faint);font-size:calc(var(--yp-fs) * .72);line-height:1.4;white-space:nowrap;cursor:pointer}
.yp-font-label{letter-spacing:.02em}
.yp-font-slider{appearance:none;-webkit-appearance:none;width:66px;height:18px;margin:0;padding:0;background:transparent;accent-color:var(--yp-soft);cursor:pointer}
.yp-font-slider::-webkit-slider-runnable-track{height:2px;border-radius:99px;background:var(--yp-line)}
.yp-font-slider::-webkit-slider-thumb{-webkit-appearance:none;width:9px;height:9px;margin-top:-3.5px;border-radius:50%;background:var(--yp-soft);border:1px solid var(--yp-surface);box-shadow:0 0 0 1px var(--yp-line)}
.yp-font-slider::-moz-range-track{height:2px;border-radius:99px;background:var(--yp-line)}
.yp-font-slider::-moz-range-thumb{width:9px;height:9px;border-radius:50%;background:var(--yp-soft);border:1px solid var(--yp-surface)}
.yp-font-value{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .68);color:var(--yp-muted);min-width:40px;text-align:right;font-variant-numeric:tabular-nums}
.yp-hero-copy{min-width:0;flex:1 1 auto}
.yp-trend{flex:0 1 144px;min-width:108px;max-width:160px;color:var(--yp-soft);padding-bottom:1px}
.yp-trend-head{display:flex;align-items:baseline;justify-content:space-between;gap:6px;font-size:calc(var(--yp-fs) * .7);line-height:1.4;color:var(--yp-faint);white-space:nowrap}
.yp-trend-count{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .64);color:var(--yp-faint);overflow:hidden;text-overflow:ellipsis}
.yp-trend-svg{display:block;width:100%;height:34px;overflow:visible;margin-top:3px;color:var(--yp-soft)}
.yp-trend-base{stroke:var(--yp-hair);stroke-width:1;vector-effect:non-scaling-stroke}
.yp-trend-area{fill:currentColor;opacity:.065}
.yp-trend-line{fill:none;stroke:currentColor;stroke-width:1.25;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke;opacity:.86}
.yp-trend-dot{fill:var(--yp-surface);stroke:currentColor;stroke-width:1;vector-effect:non-scaling-stroke}
.yp-trend-dot-last{fill:currentColor;stroke:var(--yp-surface);stroke-width:1.2}
.yp-overview{padding:14px 18px 0}
.yp-ov-top{display:flex;align-items:flex-end;justify-content:space-between;gap:8px 14px;flex-wrap:wrap}
.yp-ov-heading{min-width:0}
.yp-ov-heading .yp-eyebrow{margin-bottom:0}
.yp-ov-summary{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 10px;margin-top:2px;color:var(--yp-muted);font-size:calc(var(--yp-fs) * .8);line-height:1.5}
.yp-ov-sum{font-family:var(--yp-mono);color:var(--yp-ink);font-weight:500;font-size:calc(var(--yp-fs) * .96);letter-spacing:-.02em}
.yp-ov-sort{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.yp-ov-sortlabel{font-size:calc(var(--yp-fs) * .72);color:var(--yp-faint);margin-right:1px}
.yp-sortbtn{margin:0;padding:3px 8px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--yp-muted);font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .76);line-height:1.4;cursor:pointer;white-space:nowrap}
.yp-sortbtn:hover{color:var(--yp-ink);border-color:var(--yp-hair)}
.yp-sortbtn[aria-pressed="true"]{color:var(--yp-ink);border-color:var(--yp-line);background:var(--yp-card)}
.yp-ov-status{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:11px 0 5px;padding-top:7px;border-top:1px solid var(--yp-hair);font-size:calc(var(--yp-fs) * .72);color:var(--yp-faint);line-height:1.5}
.yp-ov-note{min-width:0;overflow-wrap:anywhere}
.yp-ov-refresh{margin:0;padding:0;border:0;background:transparent;color:var(--yp-muted);font:inherit;font-family:var(--yp-sans);font-size:inherit;cursor:pointer;text-decoration:underline;text-decoration-color:var(--yp-line);text-underline-offset:2px;white-space:nowrap}
.yp-ov-refresh:hover:not(:disabled){color:var(--yp-ink);text-decoration-color:var(--yp-soft)}
.yp-ov-headrow,.yp-ov-row{display:grid;grid-template-columns:22px minmax(0,1fr) 92px minmax(76px,auto);align-items:center;column-gap:9px}
.yp-ov-headrow{padding:2px 0 6px;border-bottom:1px solid var(--yp-hair);font-size:calc(var(--yp-fs) * .68);color:var(--yp-faint);white-space:nowrap}
.yp-ov-colspark,.yp-ov-colcost{text-align:right}
.yp-ov-row{padding:8px 0;border-bottom:1px solid var(--yp-hair);min-width:0}
.yp-ov-row[data-current="true"]{background:linear-gradient(90deg,transparent,var(--yp-card) 12%,var(--yp-card) 88%,transparent)}
.yp-ov-rank{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .72);color:var(--yp-faint);letter-spacing:.03em}
.yp-ov-session{min-width:0}
.yp-ov-titleline{display:flex;align-items:center;gap:6px;min-width:0}
.yp-ov-name{font-size:calc(var(--yp-fs) * .88);font-weight:500;color:var(--yp-ink);line-height:1.45;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.yp-ov-tag{font-size:calc(var(--yp-fs) * .66);line-height:1.45;font-weight:500;color:var(--yp-muted);border:1px solid var(--yp-hair);border-radius:999px;padding:0 6px;flex:none}
.yp-ov-meta{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .7);color:var(--yp-faint);line-height:1.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}
.yp-ov-gap{color:var(--yp-warn)}
.yp-ov-spark{display:flex;align-items:center;justify-content:flex-end;color:var(--yp-soft);min-width:0;height:33px}
.yp-ov-svg{width:84px;max-width:100%;height:30px;margin:0}
.yp-ov-empty-spark{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .68);color:var(--yp-faint)}
.yp-ov-cost{display:flex;flex-direction:column;align-items:flex-end;gap:1px;text-align:right;min-width:0}
.yp-ov-amount{font-family:var(--yp-mono);font-size:calc(var(--yp-fs) * .86);font-weight:500;color:var(--yp-ink);white-space:nowrap;letter-spacing:-.01em;line-height:1.45}
.yp-ov-amount[data-state="warn"]{font-family:var(--yp-sans);font-size:calc(var(--yp-fs) * .82);color:var(--yp-warn)}
.yp-ov-cost-sub{font-size:calc(var(--yp-fs) * .66);color:var(--yp-faint);line-height:1.4;white-space:nowrap}
.yp-ov-empty{padding:20px 8px 24px;border-top:1px solid var(--yp-hair);text-align:center}
.yp-ov-empty-title{font-size:calc(var(--yp-fs) * .92);font-weight:500;color:var(--yp-soft);margin:0 0 3px}
.yp-ov-empty-hint{font-size:calc(var(--yp-fs) * .8);color:var(--yp-faint);margin:0}
.yp-ov-loading{padding:20px 2px 24px;border-top:1px solid var(--yp-hair);color:var(--yp-muted);font-size:calc(var(--yp-fs) * .8);line-height:1.6}
.yp-side-cost{display:inline-flex;align-items:center;justify-content:flex-end;flex:none;font-family:var(--dsw-font-family,ui-sans-serif,system-ui,sans-serif);font-size:10px;line-height:1.25;font-variant-numeric:tabular-nums;letter-spacing:0;color:#5f6b67;white-space:nowrap}
[data-ds-dark-theme] .yp-side-cost{color:#96a29e}
.yp-side-cost[data-state="warn"]{color:#8b5c28}
[data-ds-dark-theme] .yp-side-cost[data-state="warn"]{color:#d3a264}

.yp-stamp{
  display:inline-flex;align-self:flex-start;align-items:center;flex-wrap:wrap;gap:2px 6px;max-width:100%;margin-top:4px;padding:0;
  border:0;border-radius:0;background:transparent;color:var(--yp-muted);
  font-family:var(--yp-sans);font-size:10.5px;line-height:1.55;box-shadow:none;
}
.yp-stamp-mark{display:inline-flex;color:var(--yp-muted);opacity:.85;flex:none}
.yp-stamp-mark .yp-mark{width:12px;height:12px}
.yp-stamp-kind{color:inherit}
.yp-stamp-cost{font-family:var(--yp-mono);font-weight:500;font-size:10.5px;letter-spacing:-.015em;color:var(--yp-soft);white-space:nowrap}
.yp-stamp-cost.yp-unpriced{font-family:var(--yp-sans);color:var(--yp-warn);font-weight:500}
.yp-stamp-meta{font-family:var(--yp-mono);font-size:9.5px;color:var(--yp-faint);white-space:nowrap}
.yp-stamp-saved{font-family:var(--yp-mono);font-size:9.5px;color:var(--yp-muted);opacity:.85;white-space:nowrap}
.yp-stamp-extra{font-family:var(--yp-mono);font-size:9.5px;font-weight:500;color:var(--yp-warn);white-space:nowrap}

@media (max-width:560px){
  .yp-rail{grid-template-columns:minmax(0,1fr);gap:0}
  .yp-card + .yp-card{border-left:0;border-top:1px solid var(--yp-hair);margin-left:0;padding-left:0}
  .yp-head{padding:12px 14px 0}
  .yp-nav{padding:5px 14px 0}
  .yp-overview{padding:13px 14px 0}
  .yp-hero{padding:14px 14px 13px}
  .yp-notices{padding:10px 14px 0}
  .yp-ledger{padding:14px 14px 0}
  .yp-method{margin:10px 14px 0}
  .yp-foot{padding:7px 14px 12px}
  .yp-deck{border-radius:14px;max-height:calc(100vh - 12px)}
  .yp-hero-money{font-size:clamp(calc(var(--yp-fs) * 2.24),8.8vw,calc(var(--yp-fs) * 2.64))}
  .yp-live{font-size:calc(var(--yp-fs) * .76)}
  .yp-calls{padding-left:26px}
  .yp-rate{padding:0 6px}
  .yp-rate:nth-child(1),.yp-rate:nth-child(3){padding-left:6px}
  .yp-rate:nth-child(1){padding-left:0}
  .yp-ov-headrow,.yp-ov-row{grid-template-columns:20px minmax(0,1fr) 76px minmax(70px,auto);column-gap:7px}
  .yp-ov-svg{width:68px}
}
@media (max-width:430px){
  .yp-kicker,.yp-dock-turn{display:none}
  .yp-pill{padding:0 5px;gap:4px}
  .yp-dock-tier{font-size:9.5px;padding:0}
  .yp-brand-latin{display:none}
  .yp-card-title{letter-spacing:0}
  .yp-section-note{display:none}
  .yp-turn-amount{max-width:48%}
  .yp-turn-sub{font-size:calc(var(--yp-fs) * .72)}
  .yp-foot{font-size:calc(var(--yp-fs) * .68)}
  .yp-nav{padding:4px 14px 0;gap:6px}
  .yp-tab{gap:0}
  .yp-font{gap:4px}
  .yp-font-label{display:none}
  .yp-font-slider{width:48px}
  .yp-font-value{min-width:36px}
  .yp-hero{flex-wrap:wrap;gap:8px 12px}
  .yp-trend{flex:1 1 100%;max-width:none;display:flex;align-items:center;gap:9px;min-width:0}
  .yp-trend-head{flex-direction:column;align-items:flex-start;gap:0;flex:none}
  .yp-trend-svg{flex:1 1 auto;width:auto;min-width:0;height:28px;margin-top:0}
  .yp-ov-headrow,.yp-ov-row{grid-template-columns:20px minmax(0,1fr) minmax(68px,auto);column-gap:7px}
  .yp-ov-headrow .yp-ov-colspark,.yp-ov-row .yp-ov-spark{display:none}
  .yp-ov-headrow .yp-ov-colcost{grid-column:3}
}
@media (prefers-reduced-motion:reduce){
  .yp-dock *,.yp-stamp *,.yp-deck *{animation:none!important;transition:none!important}
}
`

    function installStyle() {
      if (typeof document === 'undefined') return
      let node = document.getElementById(STYLE_ID)
      if (!node) {
        node = document.createElement('style')
        node.id = STYLE_ID
        document.head.appendChild(node)
      }
      if (node.textContent !== CSS) node.textContent = CSS
    }

    /* ------------------------------------------------------------------ */
    /* Components. Every amount below comes from the host projection.      */
    /* ------------------------------------------------------------------ */

    function BrandMark() {
      return h('svg', { className: 'yp-mark', viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 12, cy: 12, r: 9.2, stroke: 'currentColor', strokeOpacity: 0.22, strokeWidth: 1.4 }),
        h('path', {
          d: 'M4.7 13.2h3.7l2.1-5.1 3.4 8.8 2.4-5.2h3.2',
          stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
    }

    /** Four decimal places are always visible; the currency sign is smaller. */
    function ExactMoney({ raw }) {
      const { whole, frac } = splitDisplay(raw)
      return h('span', { className: 'yp-exact' },
        h('span', { className: 'yp-cur' }, '¥'),
        h('span', { className: 'yp-whole' }, groupThousands(whole)),
        h('span', { className: 'yp-dot' }, '.'),
        h('span', { className: 'yp-frac-main' }, frac))
    }

    function sparkValue(raw) {
      const value = bigintOf(raw)
      if (value <= 0n) return 0
      // Number() is used only for chart geometry, never for a quoted amount.
      return Math.log1p(Number(value > 1000000000000000n ? 1000000000000000n : value))
    }

    function Sparkline({ calls }) {
      const W = 72, H = 23, PAD = 3
      const recent = Array.isArray(calls) ? calls : []
      const points = recent.filter(call => call && call.pricing !== 'unpriced').slice(-28)
      if (points.length === 0) {
        return h('svg', { className: 'yp-wave', viewBox: '0 0 72 23', 'aria-hidden': 'true' },
          h('path', { className: 'yp-wave-line', d: 'M3 16.5 H69', opacity: '0.38' }))
      }
      const values = points.map(call => sparkValue(call.costHighNano))
      const low = Math.min(...values), high = Math.max(...values)
      const xs = points.map((_, index) => (
        points.length === 1 ? W / 2 : PAD + index * (W - PAD * 2) / (points.length - 1)
      ))
      const ys = values.map(value => (
        high === low ? H / 2 + 1 : H - PAD - 2 - (value - low) / (high - low) * (H - PAD * 2 - 4)
      ))
      const line = xs.map((x, index) => (index === 0 ? 'M' : 'L') + x.toFixed(2) + ' ' + ys[index].toFixed(2)).join(' ')
      const area = line + ' L' + xs[xs.length - 1].toFixed(2) + ' ' + H + ' L' + xs[0].toFixed(2) + ' ' + H + ' Z'
      return h('svg', { className: 'yp-wave', viewBox: '0 0 72 23', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
        points.length > 1 ? h('path', { className: 'yp-wave-area', d: area }) : null,
        points.length > 1 ? h('path', { className: 'yp-wave-line', d: line }) : null,
        h('circle', { className: 'yp-wave-dot', cx: xs[xs.length - 1], cy: ys[ys.length - 1], r: 2.2 }))
    }

    function CostSparkline({ points, width = 132, height = 36, label, className }) {
      const geom = trendGeometry(points, width, height)
      if (!geom) return null
      return h('svg', {
        className: 'yp-trend-svg' + (className ? ' ' + className : ''),
        viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': label,
        preserveAspectRatio: 'xMidYMid meet',
      },
      h('line', { className: 'yp-trend-base', x1: 0, y1: geom.baseline, x2: width, y2: geom.baseline }),
      geom.area ? h('path', { className: 'yp-trend-area', d: geom.area }) : null,
      h('path', { className: 'yp-trend-line', d: geom.line }),
      geom.points.map((point, index) => h('circle', {
        key: index, className: index === geom.points.length - 1 ? 'yp-trend-dot yp-trend-dot-last' : 'yp-trend-dot',
        cx: point[0], cy: point[1], r: index === geom.points.length - 1 ? 1.9 : 1.05,
      })))
    }

    /**
     * The spark is a read-only summary of the ledger itself: its inputs are
     * the same priced turn rows and its upper bound. It never feeds back into
     * any amount and adds no calls, scans or tokens.
     */
    function HeroTrend({ turns, t }) {
      const points = trendPointsFromTurns(turns)
      const geom = trendGeometry(points, 132, 36)
      if (!geom) return null
      return h('div', { className: 'yp-trend' },
        h('div', { className: 'yp-trend-head' },
          h('span', null, t('trend.label')),
          h('span', { className: 'yp-trend-count' }, t('trend.window', { count: fmtCount(geom.points.length) }))),
        h(CostSparkline, {
          points, width: 132, height: 36, label: t('trend.aria', { count: fmtCount(geom.points.length) }),
        }))
    }

    function SessionOverview({ snapshot, busy, onRefresh, catalog, currentId, t }) {
      const [sortMode, setSortMode] = useState('expensive')
      const data = snapshot && isSessionOverview(snapshot.data) ? snapshot.data : null
      const rows = data ? data.sessions : []
      const ordered = sortSessionRows(rows, sortMode)
      const totals = summarizeSessions(rows)
      const totalLow = bigintOf(totals.low), totalHigh = bigintOf(totals.high)
      const totalText = totalHigh > 0n
        ? (totalLow === totalHigh ? money(totalLow) : '≈' + rangeMoney(totalLow, totalHigh))
        : t('overview.noCost')
      let note
      if (!data) {
        note = snapshot && snapshot.unreachable ? t('overview.unavailable') : t('overview.loading')
      } else {
        const bits = []
        if (Number.isFinite(data.generatedAt)) bits.push(t('overview.generatedAt', { time: dayTimeOf(data.generatedAt) }))
        if (snapshot.unreachable) bits.push(t('overview.stale'))
        else if (busy) bits.push(t('overview.refreshing'))
        if (Number(data.skipped) > 0) bits.push(t('overview.skipped', { count: fmtCount(data.skipped) }))
        note = bits.join(' · ')
      }
      const sortButton = (mode, labelKey, hintKey) => h('button', {
        type: 'button', className: 'yp-sortbtn', 'aria-pressed': sortMode === mode ? 'true' : 'false',
        title: t(hintKey), onClick: () => setSortMode(mode),
      }, t(labelKey))
      const topId = sortMode === 'expensive' && ordered.length > 0 && Number(ordered[0].pricedCalls) > 0
        ? ordered[0].id : null
      let body
      if (!data) {
        body = h('div', { className: 'yp-ov-empty' },
          h('p', { className: 'yp-ov-empty-title' },
            t(snapshot && snapshot.unreachable ? 'overview.unavailable' : 'overview.loading')),
          snapshot && snapshot.unreachable
            ? h('p', { className: 'yp-ov-empty-hint' }, t('overview.unavailableHint'))
            : null)
      } else if (ordered.length === 0) {
        body = h('div', { className: 'yp-ov-empty' },
          h('p', { className: 'yp-ov-empty-title' }, t('overview.empty')),
          h('p', { className: 'yp-ov-empty-hint' }, t('overview.emptyHint')))
      } else {
        const list = ordered.map((row, index) => {
          const id = String(row.id)
          const priced = Number(row.pricedCalls) > 0
          const unpriced = Number(row.unpricedCalls) > 0
          const gaps = Number(row.gaps) > 0 ? Number(row.gaps) : 0
          const calls = (Number(row.pricedCalls) || 0) + (Number(row.unpricedCalls) || 0)
          const title = sessionDisplayName(row, catalog, t)
          const amount = sessionCostText(row, t)
          const trend = trendGeometry(row.trend, 100, 30)
          const trendLabel = t('overview.rowTrend', { title })
          const tags = []
          if (id === String(currentId)) tags.push(h('span', { className: 'yp-ov-tag', key: 'current' }, t('overview.current')))
          if (id === topId) tags.push(h('span', { className: 'yp-ov-tag', key: 'top' }, t('overview.richest')))
          return h('div', {
            className: 'yp-ov-row', key: id, 'data-current': id === String(currentId) ? 'true' : undefined,
          },
          h('span', { className: 'yp-ov-rank', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
          h('div', { className: 'yp-ov-session' },
            h('div', { className: 'yp-ov-titleline' },
              h('span', { className: 'yp-ov-name', title }, title), tags),
            h('div', { className: 'yp-ov-meta' },
              t('overview.meta', { calls: fmtCount(calls), tokens: fmtCount(row.totalTokens) }),
              unpriced ? ' · ' + t('overview.unpricedExtra', { count: fmtCount(row.unpricedCalls) }) : null,
              gaps > 0 ? h('span', { className: 'yp-ov-gap' }, ' · ' + t('overview.gapsSub', { count: fmtCount(gaps) })) : null)),
          h('div', { className: 'yp-ov-spark' },
            trend
              ? h(CostSparkline, { points: row.trend, width: 100, height: 30, label: trendLabel, className: 'yp-ov-svg' })
              : h('span', { className: 'yp-ov-empty-spark', 'aria-hidden': 'true' }, '—')),
          h('div', { className: 'yp-ov-cost' },
            h('span', { className: 'yp-ov-amount', 'data-state': priced ? 'priced' : 'warn' }, amount),
            priced && unpriced ? h('span', { className: 'yp-ov-cost-sub' }, t('overview.unpricedExtra', { count: fmtCount(row.unpricedCalls) })) : null,
            gaps > 0 ? h('span', { className: 'yp-ov-cost-sub' }, t('overview.gapsSub', { count: fmtCount(gaps) })) : null))
        })
        body = h(React.Fragment, null,
          h('div', { className: 'yp-ov-headrow' },
            h('span', { 'aria-hidden': 'true' }, '#'),
            h('span', null, t('overview.colSession')),
            h('span', { className: 'yp-ov-colspark' }, t('overview.colTrend')),
            h('span', { className: 'yp-ov-colcost' }, t('overview.colCost'))),
          h('div', { className: 'yp-ov-list' }, list))
      }
      return h('section', { className: 'yp-overview', 'aria-label': t('overview.eyebrow') },
        h('div', { className: 'yp-ov-top' },
          h('div', { className: 'yp-ov-heading' },
            h('p', { className: 'yp-eyebrow' }, t('overview.eyebrow')),
            h('div', { className: 'yp-ov-summary' },
              h('span', { className: 'yp-ov-sum' }, totalText),
              data ? h('span', null, t('overview.count', { count: fmtCount(rows.length) })) : null)),
          h('div', { className: 'yp-ov-sort', role: 'group', 'aria-label': t('overview.sortAria') },
            h('span', { className: 'yp-ov-sortlabel' }, t('overview.sort')),
            sortButton('expensive', 'overview.sortExpensive', 'overview.expensiveHint'),
            sortButton('recent', 'overview.sortRecent', 'overview.recentHint'))),
        h('div', { className: 'yp-ov-status' },
          h('span', { className: 'yp-ov-note' }, note),
          h('button', {
            type: 'button', className: 'yp-ov-refresh', disabled: busy, title: t('overview.refreshTitle'), onClick: onRefresh,
          }, t('overview.refresh'))),
        body,
        h('p', { className: 'yp-card-note yp-ov-sort-note' }, t('overview.sortNote')))
    }

    /**
     * Quiet one-line cost in the native session list. It renders nothing until
     * the local roll-up is available, so the native list layout is untouched
     * during startup or service failure.
     */
    function SidebarSessionCost({ sessionId, t: rawT }) {
      const t = translator(rawT)
      const snapshot = useSessionOverviewFeed()
      if (sessionId === null || sessionId === undefined) return null
      const data = snapshot && isSessionOverview(snapshot.data) ? snapshot.data : null
      if (!data) return null
      const id = String(sessionId)
      let row = null
      for (const item of data.sessions) {
        if (String(item.id) === id) { row = item; break }
      }
      if (!row) return null
      const priced = Number(row.pricedCalls) > 0
      const unpriced = Number(row.unpricedCalls) > 0
      const gaps = Number(row.gaps) > 0 ? Number(row.gaps) : 0
      const low = bigintOf(row.costLowNano), high = bigintOf(row.costHighNano)
      let text, title, state = 'priced'
      if (priced) {
        const exact = low === high
        text = exact ? money(low) : '≈' + money(low) + '–' + money(high)
        title = t(exact ? 'session.costTitle' : 'session.costRangeTitle', {
          money: exact ? money(low) : rangeMoney(low, high),
        })
        if (unpriced) title += ' · ' + t('session.unpricedTitle', { count: fmtCount(row.unpricedCalls) })
      } else if (unpriced) {
        state = 'warn'; text = t('common.unpriced')
        title = t('session.unpricedTitle', { count: fmtCount(row.unpricedCalls) })
      } else {
        state = 'warn'; text = t('session.gapBadge', { count: fmtCount(gaps) })
        title = t('session.gapTitle', { count: fmtCount(gaps) })
      }
      if (gaps > 0 && priced) title += ' · ' + t('session.gapTitle', { count: fmtCount(gaps) })
      return h('span', { className: 'yp-side-cost', 'data-state': state, title, 'aria-label': title }, text)
    }

    function useSessionCatalog(useSessions) {
      return typeof useSessions === 'function' ? useSessions(state => state) : undefined
    }

    function Anatomy({ view, t }) {
      const totals = view.totals
      const parts = [
        { key: 'cache', label: t('anat.cache'), tokens: totals.cacheReadTokens, low: totals.cacheLowNano, high: totals.cacheHighNano },
        { key: 'input', label: t('anat.input'), tokens: totals.inputTokens, low: totals.inputLowNano, high: totals.inputHighNano },
        { key: 'output', label: t('anat.output'), tokens: totals.outputTokens, low: totals.outputLowNano, high: totals.outputHighNano },
      ]
      if (Number(totals.cacheWriteTokens) > 0) {
        parts.push({ key: 'write', label: t('anat.write'), tokens: totals.cacheWriteTokens, low: '0', high: '0' })
      }
      const totalHigh = parts.reduce((sum, part) => sum + bigintOf(part.high), 0n)
      const spectrum = totalHigh > 0n
        ? parts.filter(part => bigintOf(part.high) > 0n).map(part => {
          const pct = Number((bigintOf(part.high) * 10000n) / totalHigh) / 100
          return h('span', { key: part.key, className: 'yp-seg', 'data-part': part.key, style: { width: pct + '%' } })
        })
        : null
      const rows = parts.map(part => {
        const low = bigintOf(part.low), high = bigintOf(part.high)
        const priced = high > 0n || low > 0n
        const amount = priced
          ? (low === high ? money(low) : rangeMoney(low, high))
          : (Number(part.tokens) > 0 ? t('common.unpriced') : money('0'))
        return h('div', { className: 'yp-legend-row', key: part.key },
          h('i', { className: 'yp-legend-dot', 'data-part': part.key, 'aria-hidden': 'true' }),
          h('span', { className: 'yp-legend-name' },
            part.label,
            h('span', { className: 'yp-legend-tokens' }, ' ' + t('anat.tokens', { count: fmtCount(part.tokens) }))),
          h('span', { className: 'yp-legend-cost' + (priced ? '' : ' yp-unpriced') }, amount))
      })
      return h('section', { className: 'yp-card yp-anatomy', 'aria-label': t('anat.title') },
        h('div', { className: 'yp-card-title' }, h('span', null, t('anat.title'))),
        h('div', { className: 'yp-spectrum', 'aria-hidden': 'true' }, spectrum),
        h('div', { className: 'yp-legend' }, rows),
        h('p', { className: 'yp-card-note' }, t(totals.unpricedCalls > 0 ? 'anat.unpricedNote' : 'anat.pricedNote')))
    }

    function TariffCard({ view, t, price: fallbackPrice, rateFeed }) {
      const recent = Array.isArray(view.recent) ? view.recent : []
      const last = recent.length > 0 ? recent[recent.length - 1] : null
      const live = rateFeed && rateFeed.feed && isRateStatus(rateFeed.feed.data) ? rateFeed.feed.data : null
      // A later official change must not rewrite the rates shown for an older
      // receipt. Select the snapshot that was in force at that receipt's time.
      const price = priceAtTime(live ? live.timeline : null, fallbackPrice || view.price || {}, last && last.at)
      const models = price.models || {}
      const providers = Array.isArray(price.providers) ? price.providers : []
      const entry = last && providers.includes(last.provider) && models[last.model] ? models[last.model] : null
      let badge = 'idle', badgeText = t('rate.waiting')
      let modelText = t('rate.waiting')
      if (last) {
        modelText = (last.model && (modelDisplay(last.model, price) || last.model)) || t('rate.unknown')
        if (!entry) {
          badge = 'unpriced'; badgeText = t('rate.unpriced')
        } else if (last.pricing === 'exact' && (last.tier === 'peak' || last.tier === 'offpeak')) {
          badge = last.tier
          badgeText = t(last.tier === 'peak' ? 'rate.peak' : 'rate.offpeak')
        } else if (last.pricing === 'range') {
          badge = 'range'; badgeText = t('rate.range')
        } else {
          badge = 'unpriced'; badgeText = t('rate.unpriced')
        }
      }
      let rates = null
      if (entry && last) {
        const keys = ['cache', 'input', 'output']
        let values
        let isRange = false
        if (last.pricing === 'exact' && (last.tier === 'peak' || last.tier === 'offpeak')) {
          values = keys.map(key => perMillion(entry[last.tier][key]))
        } else {
          isRange = true
          values = keys.map(key => rateRange(entry.offpeak[key], entry.peak[key]))
        }
        rates = h('div', { className: 'yp-rates' }, keys.map((key, index) => (
          h('div', { className: 'yp-rate', key },
            h('span', { className: 'yp-rate-label' }, t('rate.' + key)),
            h('span', { className: 'yp-rate-value' + (isRange ? ' yp-rate-value-range' : '') }, values[index]),
            h('span', { className: 'yp-rate-unit' }, t('rate.unit')))
        )))
      }
      let body
      if (!last) {
        body = h('p', { className: 'yp-tariff-empty' }, t('rate.waitingNote'))
      } else {
        body = h(React.Fragment, null,
          rates,
          entry ? h(React.Fragment, null,
            h('p', { className: 'yp-tariff-rule' }, t('rate.peakRule')),
            h('p', { className: 'yp-tariff-rule' }, t('rate.offpeakRule'))) : null,
          last.pricing === 'unpriced'
            ? h('p', { className: 'yp-tariff-issue' }, issueText(last, t))
            : null)
      }
      const source = typeof price.source === 'string' && price.source
        ? h('a', {
          className: 'yp-tariff-source', href: price.source, target: '_blank', rel: 'noopener noreferrer',
        }, t('rate.source', { date: price.verifiedOn || '—' }))
        : null
      const sync = rateFeed ? syncDisplay(rateFeed.feed, t) : null
      const busy = Boolean(rateFeed && (rateFeed.refreshing || (live && live.checking) || (live && live.state === 'checking')))
      const syncStatus = sync
        ? h('span', {
          className: 'yp-sync', 'data-sync': sync.state, role: 'status', 'aria-live': 'polite', title: sync.title,
        }, h('i', { 'aria-hidden': 'true' }), sync.text)
        : null
      const refresh = rateFeed
        ? h('button', {
          type: 'button', className: 'yp-sync-refresh', title: t('rate.refreshTitle'),
          disabled: busy, onClick: rateFeed.refresh,
        }, t('rate.refresh'))
        : null
      return h('section', { className: 'yp-card yp-tariff', 'aria-label': t('rate.title') },
        h('div', { className: 'yp-card-title' }, h('span', null, t('rate.title'))),
        h('div', { className: 'yp-tariff-top' },
          h('span', { className: 'yp-tariff-model' }, modelText),
          h('span', { className: 'yp-badge', 'data-tier': badge }, badgeText)),
        body,
        syncStatus || source || refresh
          ? h('div', { className: 'yp-tariff-links' }, source, syncStatus, refresh)
          : null)
    }

    function Integrity({ view, t }) {
      const totals = view.totals
      const gaps = view.gaps || { total: 0 }
      const blocks = []
      if (Number(gaps.total) > 0) {
        const definitions = [
          ['interrupted', 'gaps.interrupted', 'gaps.interruptedTip'],
          ['messages', 'gaps.messages', 'gaps.messagesTip'],
          ['attempts', 'gaps.attempts', 'gaps.attemptsTip'],
          ['invalid', 'gaps.invalid', 'gaps.invalidTip'],
          ['title', 'gaps.titleEvent', 'gaps.titleEventTip'],
          ['webSearch', 'gaps.webSearch', 'gaps.webSearchTip'],
          ['other', 'gaps.other', 'gaps.otherTip'],
        ]
        const tags = definitions.filter(item => Number(gaps[item[0]]) > 0).map(item => (
          h('span', { className: 'yp-gap-tag', key: item[0], title: t(item[2]) },
            h('span', null, t(item[1])),
            h('b', null, fmtCount(gaps[item[0]])))
        ))
        blocks.push(h('div', { className: 'yp-gapcard', key: 'gaps' },
          h('span', { className: 'yp-gap-icon', 'aria-hidden': 'true' }, '!'),
          h('div', { className: 'yp-gap-body' },
            h('p', { className: 'yp-gap-title' }, t('gaps.title', { count: fmtCount(gaps.total) })),
            h('p', { className: 'yp-gap-desc' }, t('gaps.desc')),
            h('div', { className: 'yp-gap-tags' }, tags))))
      } else if (totals.calls > 0) {
        blocks.push(h('div', { className: 'yp-okline', key: 'ok' },
          h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
            h('path', { d: 'M5 12.5l4.4 4.4L19 7.2', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' })),
          h('span', null, t('gaps.clean'))))
      }
      if (totals.unpricedCalls > 0) {
        blocks.push(h('div', { className: 'yp-notice', key: 'unpriced' },
          h('b', null, t('notice.unpricedTitle', { count: fmtCount(totals.unpricedCalls) })),
          t('notice.unpricedDesc', { tokens: fmtCount(totals.unpricedTokens) })))
      }
      if (totals.rangeCalls > 0) {
        blocks.push(h('div', { className: 'yp-notice', key: 'range' },
          h('b', null, t('notice.rangeTitle', { count: fmtCount(totals.rangeCalls) })),
          t('notice.rangeDesc')))
      }
      return blocks.length > 0 ? h('div', { className: 'yp-notices' }, blocks) : null
    }

    function CallRow({ call, price, t }) {
      const unpriced = call.pricing === 'unpriced'
      const amount = unpriced
        ? t('common.unpriced')
        : (String(call.costLowNano) === String(call.costHighNano)
          ? money(call.costLowNano)
          : rangeMoney(call.costLowNano, call.costHighNano))
      const tier = unpriced ? 'unpriced' : (call.tier || 'range')
      const kindKey = 'call.' + call.kind
      const kindLabel = t(kindKey) === kindKey ? call.kind : t(kindKey)
      let detail = t('call.tokens', {
        input: fmtCount(call.inputTokens),
        cache: fmtCount(call.cacheReadTokens),
        output: fmtCount(call.outputTokens),
      })
      if (Number(call.cacheWriteTokens) > 0) {
        detail += ' · ' + t('call.write', { count: fmtCount(call.cacheWriteTokens) })
      }
      return h('div', { className: 'yp-call-row' },
        h('i', { className: 'yp-call-pip', 'data-tier': tier, 'aria-hidden': 'true' }),
        h('div', { className: 'yp-call-body' },
          h('div', { className: 'yp-call-headline' },
            h('span', { className: 'yp-call-model' }, modelDisplay(call.model, price) || t('common.unknown')),
            h('span', { className: 'yp-call-kind' }, kindLabel),
            call.provider && call.provider !== 'deepseek'
              ? h('span', { className: 'yp-call-provider' }, call.provider)
              : null,
            h('span', { className: 'yp-call-time' }, clockOf(call.at))),
          h('div', { className: 'yp-call-detail' }, detail)),
        h('span', {
          className: 'yp-call-cost' + (unpriced ? ' yp-unpriced' : ''),
          title: unpriced ? issueText(call, t) : undefined,
        }, amount))
    }

    function TurnRow({ row, calls, price, t, maxCost }) {
      const [open, setOpen] = useState(false)
      const rawId = useId()
      const listId = 'yp-calls-' + String(rawId).replace(/[^a-zA-Z0-9_-]/g, '')
      const label = row.turn === null || row.turn === undefined
        ? t('turn.session')
        : t('turn.label', { turn: String(row.turn).padStart(2, '0') })
      const badge = row.turn === null || row.turn === undefined ? 'S' : String(row.turn).padStart(2, '0')
      const amount = rowAmountText(row, t)
      const high = bigintOf(row.costHighNano)
      const pct = row.pricedCalls > 0 && high > 0n && maxCost > 0n
        ? Math.min(100, Math.max(3, Number((high * 10000n) / maxCost) / 100))
        : 0
      const sub = [modelLine(row, price), t('turn.calls', { count: fmtCount(row.calls) })].filter(Boolean).join(' · ')
      const shown = Array.isArray(calls) ? calls.slice(-MAX_CALLS_PER_TURN) : []
      const hidden = Math.max(0, Number(row.calls) - shown.length)
      return h('div', { className: 'yp-turn' },
        h('button', {
          type: 'button', className: 'yp-turn-head', 'aria-expanded': open ? 'true' : 'false',
          'aria-controls': listId,
          'aria-label': open
            ? t('turn.collapse', { label })
            : t('turn.expand', { label }),
          onClick: () => setOpen(value => !value),
        },
        h('span', { className: 'yp-turn-no', 'aria-hidden': 'true' }, badge),
        h('span', { className: 'yp-turn-main' },
          h('span', { className: 'yp-turn-line' },
            h('span', { className: 'yp-turn-title' }, label),
            row.lastAt ? h('span', { className: 'yp-turn-time' }, clockOf(row.lastAt)) : null),
          h('span', { className: 'yp-turn-sub' }, sub),
          h('span', { className: 'yp-turn-bar', 'aria-hidden': 'true' },
            h('i', { style: { width: pct + '%' } }))),
        h('span', { className: 'yp-turn-amount' },
          h('span', { className: 'yp-turn-cost' + (row.pricedCalls === 0 ? ' yp-unpriced' : '') }, amount),
          row.pricedCalls > 0 && row.unpricedCalls > 0
            ? h('span', { className: 'yp-unpriced-extra' }, t('turn.unpricedExtra', { count: fmtCount(row.unpricedCalls) }))
            : null),
        h('span', { className: 'yp-turn-caret', 'aria-hidden': 'true' },
          h('svg', { viewBox: '0 0 24 24', fill: 'none' },
            h('path', { d: 'm6 9 6 6 6-6', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' })))),
        open ? h('div', { className: 'yp-calls', id: listId },
          shown.map(call => h(CallRow, { key: call.seq, call, price, t })),
          hidden > 0
            ? h('div', { className: 'yp-turn-more' },
              t('turn.more', { count: fmtCount(hidden), kept: fmtCount(MAX_RECENT_DRAWN) }))
            : null)
          : null)
    }

    function TurnLedger({ turns, recent, price, t }) {
      const [showAll, setShowAll] = useState(false)
      const allTurns = Array.isArray(turns) ? turns : []
      const byTurn = new Map()
      for (const call of (Array.isArray(recent) ? recent : [])) {
        const key = turnKeyOf(call)
        if (!byTurn.has(key)) byTurn.set(key, [])
        byTurn.get(key).push(call)
      }
      const visible = showAll ? allTurns : allTurns.slice(0, MAX_TURNS_CLOSED)
      let maxCost = 0n
      for (const row of allTurns) {
        if (row.pricedCalls > 0 && bigintOf(row.costHighNano) > maxCost) maxCost = bigintOf(row.costHighNano)
      }
      return h('section', { className: 'yp-ledger', 'aria-label': t('turn.section') },
        h('div', { className: 'yp-section-head' },
          h('span', { className: 'yp-section-title' }, t('turn.section')),
          h('span', { className: 'yp-section-note' }, t('turn.note'))),
        allTurns.length === 0
          ? h('div', { className: 'yp-empty' },
            h('p', { className: 'yp-empty-title' }, t('turn.empty')),
            h('p', { className: 'yp-empty-hint' }, t('turn.emptyHint')))
          : h(React.Fragment, null,
            h('div', { className: 'yp-turns' }, visible.map(row => (
              h(TurnRow, {
                key: turnKeyOf(row), row, calls: byTurn.get(turnKeyOf(row)) || [], price, t, maxCost,
              })
            ))),
            allTurns.length > MAX_TURNS_CLOSED
              ? h('button', {
                type: 'button', className: 'yp-showall', 'aria-expanded': showAll ? 'true' : 'false',
                onClick: () => setShowAll(value => !value),
              }, t(showAll ? 'turn.showLess' : 'turn.showAll', {
                count: showAll ? MAX_TURNS_CLOSED : allTurns.length,
              }))
              : null,
            h('p', { className: 'yp-detail-note' }, t('turn.detailNote', { kept: fmtCount(MAX_RECENT_DRAWN) }))))
    }

    function MethodDetails({ view, t, price: currentPrice }) {
      const price = currentPrice || view.price || {}
      const models = price.models || {}
      const buckets = ['cache', 'input', 'output']
      const tiers = ['offpeak', 'peak']
      const header = h('thead', null,
        h('tr', null,
          h('th', { rowSpan: 2 }, t('method.model')),
          h('th', { colSpan: 3, className: 'yp-group-start' }, t('method.offpeak')),
          h('th', { colSpan: 3, className: 'yp-group-start' }, t('method.peak'))),
        h('tr', null, tiers.flatMap(tier => buckets.map((bucket, index) => (
          h('th', { key: tier + '-' + bucket, className: index === 0 ? 'yp-group-start' : undefined }, t('method.' + bucket))
        )))))
      const rows = Object.keys(models).map(id => {
        const entry = models[id]
        return h('tr', { key: id },
          h('td', null, entry.label),
          tiers.flatMap(tier => buckets.map((bucket, index) => (
            h('td', {
              key: tier + '-' + bucket,
              className: index === 0 ? 'yp-group-start' : undefined,
            }, perMillion(entry[tier][bucket]))
          ))))
      })
      const body = rows.length > 0
        ? rows
        : h('tr', null, h('td', { colSpan: 7 }, t('rate.waitingNote')))
      const source = typeof price.source === 'string' && price.source
        ? h('a', { href: price.source, target: '_blank', rel: 'noopener noreferrer' }, t('method.source'))
        : null
      return h('details', { className: 'yp-method' },
        h('summary', null, t('method.summary')),
        h('div', { className: 'yp-method-body' },
          h('ul', null, [1, 2, 3, 4, 5].map(index => h('li', { key: index }, t('method.li' + index)))),
          h('details', { className: 'yp-method-price' },
            h('summary', null, t('method.priceSummary')),
            h('div', { className: 'yp-table-wrap' },
              h('table', { className: 'yp-table' }, header, h('tbody', null, body)))),
          h('div', { className: 'yp-method-links' },
            source,
            h('span', null, t('method.verified', {
              version: price.version || '—', date: price.verifiedOn || '—',
            })))))
    }

    function CloseGlyph() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('path', {
          d: 'M6 6l12 12M18 6 6 18', stroke: 'currentColor', strokeWidth: 1.8,
          strokeLinecap: 'round',
        }))
    }

    function Deck({ view, t, sessionId, panelRef, closeRef, onClose, catalog }) {
      const [activeView, setActiveView] = useState('session')
      const [fontSize, setFontSize] = useFontPreference()
      const [overviewBusy, setOverviewBusy] = useState(false)
      const overviewSnapshot = useSessionOverviewFeed()
      const refreshOverview = useCallback(async () => {
        setOverviewBusy(true)
        try { await refreshSessionOverview(true) } finally { setOverviewBusy(false) }
      }, [])
      useEffect(() => { void refreshSessionOverview(true) }, [])
      const chooseView = next => {
        setActiveView(next)
        if (panelRef && panelRef.current) panelRef.current.scrollTop = 0
        if (next === 'overview') void refreshOverview()
      }
      const totals = view.totals || {}
      const price = view.price || {}
      const rates = useRateFeed(true)
      const liveStatus = isRateStatus(rates.feed.data) ? rates.feed.data : null
      const currentPrice = liveStatus && liveStatus.catalog ? liveStatus.catalog : price
      const gaps = view.gaps || { total: 0 }
      const recent = Array.isArray(view.recent) ? view.recent : []
      const turns = Array.isArray(view.turns) ? view.turns : []
      const tierKey = tierKeyOf(view)
      const tierLabel = tierLabelOf(tierKey, t)
      const calls = Number(totals.calls) || 0
      const gapTotal = Number(gaps.total) || 0
      const hasPriced = Number(totals.pricedCalls) > 0
      const low = bigintOf(totals.costLowNano)
      const high = bigintOf(totals.costHighNano)
      const isRange = hasPriced && low !== high
      const waiting = !hasPriced && (calls > 0 || gapTotal > 0 || Number(totals.unreported) > 0)
      let heroMoney
      if (hasPriced) {
        heroMoney = isRange
          ? h(React.Fragment, null,
            h('span', { className: 'yp-hero-approx' }, '≈'),
            h(ExactMoney, { raw: totals.costLowNano }),
            h('span', { className: 'yp-hero-dash' }, '–'),
            h(ExactMoney, { raw: totals.costHighNano }))
          : h(ExactMoney, { raw: totals.costLowNano })
      } else if (calls > 0) {
        heroMoney = t('common.unpriced')
      } else if (gapTotal > 0) {
        heroMoney = t('deck.heroWaiting')
      } else {
        heroMoney = h(ExactMoney, { raw: '0' })
      }
      const chips = []
      if (calls > 0) chips.push(h('span', { className: 'yp-chip', key: 'calls' }, t('deck.calls', { count: fmtCount(calls) })))
      if (Number(totals.totalTokens) > 0) {
        chips.push(h('span', { className: 'yp-chip', key: 'tokens' }, t('deck.tokens', { count: fmtCount(totals.totalTokens) })))
      }
      const savedLow = bigintOf(totals.savedLowNano), savedHigh = bigintOf(totals.savedHighNano)
      if (savedHigh > 0n) {
        const savedText = savedLow === savedHigh
          ? money(savedLow)
          : rangeMoney(savedLow, savedHigh)
        chips.push(h('span', {
          className: 'yp-chip yp-chip-saved', key: 'saved', title: t('deck.cacheSavedTitle'),
        }, t('deck.cacheSaved', { money: savedText })))
      }
      if (isRange) chips.push(h('span', { className: 'yp-chip yp-chip-warn', key: 'range' }, t('deck.heroRange')))
      const tab = (id, labelKey) => h('button', {
        type: 'button', className: 'yp-tab', role: 'tab', 'aria-selected': activeView === id ? 'true' : 'false',
        'aria-controls': 'yp-view-' + id, onClick: () => chooseView(id),
      }, t(labelKey))
      const sessionPanel = h('div', { id: 'yp-view-session', role: 'tabpanel',
        'aria-label': t('nav.session'), style: activeView === 'session' ? undefined : { display: 'none' } },
      h('section', { className: 'yp-hero', 'aria-label': t('deck.title') },
        h('div', { className: 'yp-hero-copy' },
          h('p', { className: 'yp-eyebrow' }, t(hasPriced ? 'deck.eyebrow' : 'deck.eyebrowWaiting')),
          h('div', { className: 'yp-hero-money' + (waiting ? ' yp-hero-placeholder' : '') }, heroMoney),
          chips.length > 0 ? h('div', { className: 'yp-hero-meta' }, chips) : null),
        h(HeroTrend, { turns, t })),
      h('div', { className: 'yp-rail' },
        h(Anatomy, { view, t }),
        h(TariffCard, { view, t, price: currentPrice, rateFeed: rates })),
      h(Integrity, { view, t }),
      h(TurnLedger, { key: sessionId, turns, recent, price: currentPrice, t }),
      h(MethodDetails, { view, t, price: currentPrice }))
      return h('div', {
        className: 'yp-deck', ref: panelRef, role: 'dialog', 'aria-modal': 'false',
        'aria-label': t('deck.title'), tabIndex: -1, style: { fontSize: fontSize + 'px', '--yp-fs': fontSize + 'px' },
      },
      h('div', { className: 'yp-deck-fore' },
        h('header', { className: 'yp-head' },
          h('div', { className: 'yp-brand' },
            h('span', { className: 'yp-brand-seal' }, h(BrandMark)),
            h('span', { className: 'yp-brand-text' },
              h('span', { className: 'yp-brand-name' },
                t('dock.brand'),
                h('span', { className: 'yp-brand-latin' }, 'YUANPULSE')))),
          h('div', { className: 'yp-head-tools' },
            h('span', { className: 'yp-live', title: t('deck.liveTitle') },
              h('i', { 'aria-hidden': 'true' }), t('deck.live')),
            h('button', {
              ref: closeRef, type: 'button', className: 'yp-close',
              'aria-label': t('deck.close'), title: t('deck.close'), onClick: onClose,
            }, h(CloseGlyph)))),
        h('div', { className: 'yp-nav' },
          h('div', { className: 'yp-tabs', role: 'tablist', 'aria-label': t('nav.aria') },
            tab('session', 'nav.session'),
            tab('overview', 'nav.overview')),
          h('label', { className: 'yp-font', title: t('font.aria') },
            h('span', { className: 'yp-font-label' }, t('font.label')),
            h('input', {
              type: 'range', className: 'yp-font-slider', min: FONT_SIZE_MIN, max: FONT_SIZE_MAX, step: FONT_SIZE_STEP,
              value: fontSize, 'aria-label': t('font.aria'), onChange: event => setFontSize(event.target.value),
            }),
            h('output', { className: 'yp-font-value' }, fontSizeLabel(fontSize)))),
        sessionPanel,
        h('div', { id: 'yp-view-overview', role: 'tabpanel', 'aria-label': t('nav.overview'),
          style: activeView === 'overview' ? undefined : { display: 'none' } },
        h(SessionOverview, {
          snapshot: overviewSnapshot, busy: overviewBusy, onRefresh: refreshOverview,
          catalog, currentId: sessionId, t,
        })),
        h('footer', { className: 'yp-foot' },
          h('span', null, h(BrandMark), t('footer.zero')),
          h('span', null, t('footer.nonfinal')))))
    }

    function YuanPulseDock({ t: rawT, sessionId, useProjection, useSessions }) {
      const t = translator(rawT)
      const view = typeof useProjection === 'function' ? useProjection(PROJECTION_KEY) : undefined
      const sessionCatalog = useSessionCatalog(useSessions)
      const [open, setOpen] = useState(false)
      const uid = String(useId()).replace(/[^a-zA-Z0-9_-]/g, '')
      const triggerId = 'yp-trigger-' + uid
      const panelId = 'yp-panel-' + uid
      const rootRef = useRef(null), triggerRef = useRef(null), panelRef = useRef(null), closeRef = useRef(null)
      const hasView = Boolean(view && view.totals)
      const totals = hasView ? view.totals : null
      const gaps = hasView && view.gaps ? view.gaps : { total: 0 }
      const gapTotal = Number(gaps.total) || 0
      const tierKey = tierKeyOf(view)
      const tierLabel = tierLabelOf(tierKey, t)
      let headline = t('dock.syncing')
      if (totals) {
        const low = bigintOf(totals.costLowNano), high = bigintOf(totals.costHighNano)
        if (totals.pricedCalls > 0) {
          headline = low === high ? money(low) : rangeMoney(low, high)
        } else if (totals.calls > 0) {
          headline = t('common.unpriced')
        } else if (gapTotal > 0 || Number(totals.unreported) > 0) {
          headline = t('dock.waitingReceipt')
        } else {
          headline = money('0')
        }
      }
      const latestTurn = hasView && Array.isArray(view.turns)
        ? view.turns.find(row => row.turn !== null && row.turn !== undefined && row.calls > 0)
        : null
      const latestTurnAmount = latestTurn ? rowAmountText(latestTurn, t) : ''
      const ariaLabel = t('dock.aria', { money: headline, tier: tierLabel, gaps: gapTotal })

      const closeAndRestore = useCallback(() => {
        setOpen(false)
        requestAnimationFrame(() => {
          const trigger = triggerRef.current
          if (trigger && typeof trigger.focus === 'function') trigger.focus()
        })
      }, [])

      useEffect(() => {
        setOpen(false)
      }, [sessionId])

      useIsoLayoutEffect(() => {
        if (!open || !hasView) return undefined
        const panel = panelRef.current, root = rootRef.current
        if (!panel || !root) return undefined
        let native = false
        try {
          panel.setAttribute('popover', 'manual')
          if (!panel.matches(':popover-open')) panel.showPopover()
          native = panel.matches(':popover-open')
        } catch (error) {
          native = false
        }
        if (!native) {
          try { panel.removeAttribute('popover') } catch (error) { /* keep the fallback visible */ }
          panel.style.display = 'block'
          panel.style.zIndex = '2147483000'
        }
        const place = () => {
          const rect = root.getBoundingClientRect()
          const vw = document.documentElement.clientWidth || window.innerWidth
          const vh = window.innerHeight || document.documentElement.clientHeight
          const margin = 8, gap = 8
          // On the desktop shell the native titlebar overlays the top of the
          // web view. Keep the ledger below it so its live indicator and close
          // button stay clickable even when a tall ledger is height-capped.
          const titlebar = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--dsh-windows-titlebar-height'), 10) || 0
          const topSafe = margin + Math.max(0, titlebar)
          const width = Math.min(620, Math.max(220, vw - margin * 2))
          let left = rect.left + rect.width / 2 - width / 2
          left = Math.min(Math.max(margin, left), Math.max(margin, vw - width - margin))
          const above = rect.top - gap - topSafe
          const below = vh - rect.bottom - gap - margin
          panel.style.left = Math.round(left) + 'px'
          panel.style.right = 'auto'
          panel.style.width = Math.round(width) + 'px'
          if (above >= 240 || above >= below) {
            panel.style.top = 'auto'
            panel.style.bottom = Math.round(vh - rect.top + gap) + 'px'
            panel.style.maxHeight = Math.round(Math.min(760, Math.max(120, above))) + 'px'
          } else {
            const top = Math.min(
              Math.max(topSafe, Math.round(rect.bottom + gap)),
              Math.max(topSafe, vh - margin - 120))
            panel.style.top = top + 'px'
            panel.style.bottom = 'auto'
            panel.style.maxHeight = Math.round(Math.min(760, Math.max(120, vh - top - margin))) + 'px'
          }
        }
        place()
        const focusFrame = requestAnimationFrame(() => {
          const close = closeRef.current
          if (close && typeof close.focus === 'function') close.focus({ preventScroll: true })
        })
        const onResize = () => place()
        const onScroll = event => {
          const target = event.target
          if (target === panel || (target && typeof target.nodeType === 'number' && panel.contains(target))) return
          place()
        }
        window.addEventListener('resize', onResize)
        window.addEventListener('scroll', onScroll, true)
        return () => {
          cancelAnimationFrame(focusFrame)
          window.removeEventListener('resize', onResize)
          window.removeEventListener('scroll', onScroll, true)
          if (native) {
            try { if (panel.matches(':popover-open')) panel.hidePopover() } catch (error) { /* already detached */ }
          } else {
            panel.style.display = ''
            panel.style.zIndex = ''
          }
        }
      }, [open, hasView])

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = event => {
          const root = rootRef.current
          const target = event.target
          if (root && target && typeof target.nodeType === 'number' && !root.contains(target)) setOpen(false)
        }
        const onKeyDown = event => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault()
            closeAndRestore()
          }
        }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown)
        }
      }, [open, closeAndRestore])

      return h('div', { className: 'yp-dock', ref: rootRef },
        h('button', {
          ref: triggerRef, id: triggerId, type: 'button', className: 'yp-pill',
          'aria-haspopup': 'dialog', 'aria-expanded': open ? 'true' : 'false',
          'aria-controls': panelId, 'aria-label': ariaLabel,
          title: ariaLabel + ' · ' + t('dock.open'),
          onClick: () => setOpen(value => !value),
        },
        h('span', { className: 'yp-orb', 'aria-hidden': 'true' }, h(BrandMark)),
        h('span', { className: 'yp-kicker', 'aria-hidden': 'true' }, t('dock.brand')),
        h('span', { className: 'yp-rule', 'aria-hidden': 'true' }),
        h('span', { className: 'yp-total' }, headline),
        totals && totals.pricedCalls > 0 && totals.unpricedCalls > 0
          ? h('span', { className: 'yp-unpriced-extra' },
            t('dock.unpricedExtra', { count: fmtCount(totals.unpricedCalls) }))
          : null,
        latestTurn
          ? h('span', { className: 'yp-dock-turn' }, t('dock.turn') + ' ' + latestTurnAmount)
          : null,
        h('span', { className: 'yp-dock-tier', 'data-tier': tierKey, title: tierTitleOf(tierKey, t) },
          h('i', { 'aria-hidden': 'true' }), tierLabel),
        gapTotal > 0
          ? h('span', { className: 'yp-gap-badge', title: t('dock.gapsTitle', { count: fmtCount(gapTotal) }) },
            h('i', { className: 'yp-gap-glyph', 'aria-hidden': 'true' }),
            t('dock.gaps', { count: fmtCount(gapTotal) }))
          : null,
        h('svg', { className: 'yp-chev', viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
          h('path', {
            d: 'm6 9 6 6 6-6', stroke: 'currentColor', strokeWidth: 2,
            strokeLinecap: 'round', strokeLinejoin: 'round',
          }))),
        open && hasView
          ? h(Deck, {
            view, t, sessionId, panelRef, closeRef, onClose: closeAndRestore, catalog: sessionCatalog,
          })
          : null)
    }

    function YuanPulseStamp({ t: rawT, turn, useProjection }) {
      const t = translator(rawT)
      const view = typeof useProjection === 'function' ? useProjection(PROJECTION_KEY) : undefined
      if (!view || !Array.isArray(view.turns)) return null
      const number = turn && typeof turn.turn === 'number' ? turn.turn : null
      const row = view.turns.find(item => item.turn === number)
      if (!row || Number(row.calls) === 0) return null
      const label = number === null
        ? t('tail.session')
        : t('tail.turn', { turn: String(number).padStart(2, '0') })
      const amount = rowAmountText(row, t)
      const savedLow = bigintOf(row.savedLowNano), savedHigh = bigintOf(row.savedHighNano)
      const saved = savedHigh > 0n
        ? (savedLow === savedHigh ? money(savedLow) : rangeMoney(savedLow, savedHigh))
        : null
      return h('div', { className: 'yp-stamp', title: t('tail.title') },
        h('span', { className: 'yp-stamp-mark', 'aria-hidden': 'true' }, h(BrandMark)),
        h('span', { className: 'yp-stamp-kind' }, label),
        h('strong', { className: 'yp-stamp-cost' + (row.pricedCalls === 0 ? ' yp-unpriced' : '') }, amount),
        h('span', { className: 'yp-stamp-meta' },
          t('tail.calls', { count: fmtCount(row.calls) }) + ' · ' + fmtCount(row.totalTokens) + ' tok'),
        saved
          ? h('span', { className: 'yp-stamp-saved' }, t('tail.saved', { money: saved }))
          : null,
        row.pricedCalls > 0 && row.unpricedCalls > 0
          ? h('span', { className: 'yp-stamp-extra' },
            t('tail.unpricedExtra', { count: fmtCount(row.unpricedCalls) }))
          : null)
    }

    return {
      inject: ['slots', 'locale'],
      components: { YuanPulseDock, YuanPulseStamp, BrandMark, Sparkline },
      formatters: Object.freeze({
        money, rangeMoney, perMillion, rateRange, splitDisplay,
        isRateStatus, priceAtTime, syncDisplay,
        clampFontSize, fontSizeLabel, readFontPreference, saveFontPreference,
        isNanoString, isSessionOverview, sortSessionRows, summarizeSessions,
        trendGeometry, trendPointsFromTurns, sessionDisplayName, sessionCostText,
      }),
      apply(ctx) {
        installStyle()
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-yuanpulse: locale')
        ctx.effect(() => ctx.slots.inject('conversation.composer.dock', () => (
          ctx.slots.register({
            name: 'conversation.composer.dock', id: 'yuanpulse.dock', order: 47, locale: NS,
          }, YuanPulseDock)
        )), 'dsh-yuanpulse: composer dock')
        ctx.effect(() => ctx.slots.inject('conversation.chat.turnTail', () => (
          ctx.slots.register({
            name: 'conversation.chat.turnTail', id: 'yuanpulse.turn', order: 41, locale: NS,
          }, YuanPulseStamp)
        )), 'dsh-yuanpulse: turn tail')
        ctx.effect(() => ctx.slots.inject('sidebar.session.row.trailing', () => (
          ctx.slots.register({
            name: 'sidebar.session.row.trailing', id: 'yuanpulse.sessionCost', order: 60, locale: NS,
          }, SidebarSessionCost)
        )), 'dsh-yuanpulse: sidebar session cost')
      },
    }
  },
})
