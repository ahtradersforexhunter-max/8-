export type IntelStatus = 'live' | 'delayed' | 'unavailable';

export interface IntelSeriesPoint {
  label: string;
  value: number;
}

export interface IntelMetric {
  label: string;
  value: string;
  sublabel?: string;
}

export interface IntelNewsItem {
  title: string;
  publisher: string;
  publishedAt: string;
  url: string;
  summary?: string;
}

export interface LiveIntelResponse {
  kind: 'gold' | 'weather' | 'news' | 'markets';
  status: IntelStatus;
  title: string;
  summary: string;
  speakUrduSummary: string;
  provider: string;
  sourceUrl?: string;
  updatedAt: string;
  timeframe?: '24h' | '7d' | '1m';
  metrics: IntelMetric[];
  series?: IntelSeriesPoint[];
  newsItems?: IntelNewsItem[];
  unit?: string;
  error?: string;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SENTEX-Intelligence/3.0',
        Accept: 'application/json, text/xml, application/xml, */*',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 6000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'SENTEX-Intelligence/3.0' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveWeather(cityOrQuery?: string, lat?: number, lon?: number): Promise<LiveIntelResponse> {
  const nowIso = new Date().toISOString();
  try {
    let targetLat = typeof lat === 'number' && !Number.isNaN(lat) ? lat : undefined;
    let targetLon = typeof lon === 'number' && !Number.isNaN(lon) ? lon : undefined;
    let placeLabel = cityOrQuery?.trim() || 'Lahore, Pakistan';

    if (targetLat === undefined || targetLon === undefined) {
      const cleanedCity = (cityOrQuery || 'Lahore')
        .replace(/\b(weather|mausam|temperature|forecast|today|aj|aaj|ka|ki|in|at|for|check|batao|kya|hai|please)\b/gi, ' ')
        .replace(/[?!.,]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || 'Lahore';

      const geo = await fetchJsonWithTimeout<{
        results?: Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>;
      }>(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanedCity)}&count=1&language=en&format=json`);

      const first = geo.results?.[0];
      if (!first) {
        return {
          kind: 'weather',
          status: 'unavailable',
          title: `Weather — ${cleanedCity}`,
          summary: `Could not locate coordinates for "${cleanedCity}". Please specify a valid city name.`,
          speakUrduSummary: `${cleanedCity} ka mausam check karne ke liye durust shehar ka naam likhein.`,
          provider: 'Open-Meteo Geocoding',
          updatedAt: nowIso,
          metrics: [],
          error: `Location "${cleanedCity}" not found.`,
        };
      }
      targetLat = first.latitude;
      targetLon = first.longitude;
      placeLabel = [first.name, first.admin1, first.country].filter(Boolean).join(', ');
    }

    const forecast = await fetchJsonWithTimeout<{
      current?: {
        time?: string;
        temperature_2m?: number;
        apparent_temperature?: number;
        relative_humidity_2m?: number;
        wind_speed_10m?: number;
        precipitation?: number;
        weather_code?: number;
      };
      hourly?: {
        time?: string[];
        temperature_2m?: number[];
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
      };
    }>(
      `https://api.open-meteo.com/v1/forecast?latitude=${targetLat}&longitude=${targetLon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,precipitation,weather_code&hourly=temperature_2m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=3`
    );

    const c = forecast.current;
    if (!c || typeof c.temperature_2m !== 'number') {
      throw new Error('Weather sensor payload incomplete.');
    }

    const series: IntelSeriesPoint[] = [];
    const hTimes = forecast.hourly?.time || [];
    const hTemps = forecast.hourly?.temperature_2m || [];
    for (let i = 0; i < Math.min(24, hTimes.length, hTemps.length); i += 3) {
      series.push({
        label: hTimes[i]?.slice(11, 16) || `${i}h`,
        value: Number(hTemps[i].toFixed(1)),
      });
    }

    const highToday = forecast.daily?.temperature_2m_max?.[0];
    const lowToday = forecast.daily?.temperature_2m_min?.[0];

    const summary = `Live weather in ${placeLabel}: ${c.temperature_2m}°C (feels like ${c.apparent_temperature ?? c.temperature_2m}°C), humidity ${c.relative_humidity_2m ?? '—'}%, wind ${c.wind_speed_10m ?? '—'} km/h.`;
    const speakUrduSummary = `${placeLabel} mein is waqt darja hararat ${c.temperature_2m} degree centigrade hai, nami ${c.relative_humidity_2m ?? 0} feesad aur hawa ${c.wind_speed_10m ?? 0} kilometer fi ghanta hai.`;

    return {
      kind: 'weather',
      status: 'live',
      title: `Live Weather — ${placeLabel}`,
      summary,
      speakUrduSummary,
      provider: 'Open-Meteo Live Meteorological Feed',
      sourceUrl: 'https://open-meteo.com/',
      updatedAt: c.time ? new Date(c.time).toISOString() : nowIso,
      unit: '°C',
      metrics: [
        { label: 'Temperature', value: `${c.temperature_2m}°C`, sublabel: `Feels like ${c.apparent_temperature ?? c.temperature_2m}°C` },
        { label: 'Humidity', value: `${c.relative_humidity_2m ?? '—'}%`, sublabel: 'Relative' },
        { label: 'Wind', value: `${c.wind_speed_10m ?? '—'} km/h`, sublabel: `Rain: ${c.precipitation ?? 0} mm` },
        {
          label: '24h Range',
          value: highToday !== undefined && lowToday !== undefined ? `${lowToday}° / ${highToday}°C` : '—',
          sublabel: 'Min / Max',
        },
      ],
      series,
    };
  } catch (err) {
    return {
      kind: 'weather',
      status: 'unavailable',
      title: 'Weather Feed Unavailable',
      summary: 'Live weather service is temporarily unreachable. Please check internet connectivity or retry shortly.',
      speakUrduSummary: 'Live mausam ki maloomat is waqt dastiyab nahi hain. Barah-e-karam dubara koshish karein.',
      provider: 'Open-Meteo Live Meteorological Feed',
      updatedAt: nowIso,
      metrics: [],
      error: err instanceof Error ? err.message : 'Weather feed unavailable',
    };
  }
}

export async function fetchLiveMarkets(
  openAiApiKey?: string | null,
  focus: 'gold' | 'markets' = 'markets',
  timeframe: '24h' | '7d' | '1m' = '7d'
): Promise<LiveIntelResponse> {
  const nowIso = new Date().toISOString();
  const metrics: IntelMetric[] = [];
  let series: IntelSeriesPoint[] = [];
  let summary = '';
  let speakUrduSummary = '';
  let status: IntelStatus = 'unavailable';
  let provider = 'CoinGecko & Open Exchange Rates';
  let sourceUrl = 'https://www.coingecko.com/';

  // 1. Live Forex USD -> PKR, EUR, GBP
  let usdToPkr: number | null = null;
  try {
    const fx = await fetchJsonWithTimeout<{ rates?: Record<string, number>; time_last_update_utc?: string }>(
      'https://open.er-api.com/v6/latest/USD',
      5000
    );
    if (fx.rates?.PKR) {
      usdToPkr = fx.rates.PKR;
      metrics.push({ label: 'USD / PKR', value: `PKR ${usdToPkr.toFixed(2)}`, sublabel: 'Open FX spot' });
      status = 'live';
    }
    if (fx.rates?.EUR) {
      metrics.push({ label: 'EUR / USD', value: `$${(1 / fx.rates.EUR).toFixed(4)}`, sublabel: 'FX rate' });
    }
  } catch {
    // non-fatal; continue to other sources
  }

  // 2. Live Gold (XAU/USD) via Binance PAXGUSDT proxy +/or OpenAI Web Search Responses API
  if (focus === 'gold') {
    let xauUsd: number | null = null;
    let changePct: number | null = null;

    // Try Binance public PAXG/USDT spot + klines (1 PAXG tracks 1 fine troy oz London Good Delivery gold)
    try {
      const ticker = await fetchJsonWithTimeout<{ lastPrice?: string; priceChangePercent?: string }>(
        'https://api.binance.com/api/v3/ticker/24hr?symbol=PAXGUSDT',
        4500
      );
      if (ticker.lastPrice && Number(ticker.lastPrice) > 1000) {
        xauUsd = Number(ticker.lastPrice);
        changePct = Number(ticker.priceChangePercent || '0');
        provider = 'Binance Gold-Backed Spot (PAXG/XAU) + Open FX';
        sourceUrl = 'https://www.binance.com/en/trade/PAXG_USDT';
        status = 'live';
      }

      const interval = timeframe === '24h' ? '1h' : timeframe === '1m' ? '1d' : '1d';
      const limit = timeframe === '24h' ? 24 : timeframe === '1m' ? 30 : 7;
      const klines = await fetchJsonWithTimeout<Array<[number, string, string, string, string]>>(
        `https://api.binance.com/api/v3/klines?symbol=PAXGUSDT&interval=${interval}&limit=${limit}`,
        4500
      );
      if (Array.isArray(klines) && klines.length > 0) {
        series = klines.map((k) => {
          const d = new Date(k[0]);
          const label =
            timeframe === '24h'
              ? d.toISOString().slice(11, 16)
              : d.toISOString().slice(5, 10);
          return { label, value: Number(Number(k[4]).toFixed(2)) };
        });
      }
    } catch {
      // Fallback to OpenAI web search if configured below
    }

    if (xauUsd === null && openAiApiKey?.trim()) {
      try {
        const res = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${openAiApiKey.trim()}`,
          },
          body: JSON.stringify({
            model: 'gpt-4o-mini',
            tools: [{ type: 'web_search_preview' }],
            input:
              'What is the latest live spot Gold price per troy ounce in USD (XAU/USD) right now? Reply strictly in JSON: {"xauUsd": number, "source": string}.',
          }),
          signal: AbortSignal.timeout(9000),
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            output_text?: string;
            output?: Array<{ content?: Array<{ text?: string }> }>;
          };
          const rawText =
            payload.output_text ||
            payload.output
              ?.flatMap((o) => o.content || [])
              .map((c) => c.text || '')
              .join('') ||
            '{}';
          const jsonMatch = rawText.match(/\{[\s\S]*\}/);
          const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText) as {
            xauUsd?: number;
            source?: string;
          };
          if (typeof parsed.xauUsd === 'number' && parsed.xauUsd > 500) {
            xauUsd = parsed.xauUsd;
            provider = parsed.source || 'OpenAI Live Search Spot';
            status = 'delayed';
          }
        }
      } catch {
        // leave unavailable
      }
    }

    if (xauUsd !== null) {
      metrics.unshift({
        label: 'Gold (XAU / USD)',
        value: `$${xauUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/oz`,
        sublabel: changePct !== null ? `${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% (24h)` : 'Spot ounce',
      });
      if (usdToPkr !== null) {
        // 1 tola = 11.6638g; 1 troy oz = 31.1035g
        const pkrPerTola = (xauUsd / 31.1035) * 11.6638 * usdToPkr;
        metrics.push({
          label: 'Est. 24K / Tola (PKR)',
          value: `PKR ${Math.round(pkrPerTola).toLocaleString('en-US')}`,
          sublabel: 'Computed from live XAU & USD/PKR',
        });
      }
      summary = `Live Gold (XAU/USD): $${xauUsd.toFixed(2)} per oz${
        usdToPkr ? ` (~PKR ${Math.round((xauUsd / 31.1035) * 11.6638 * usdToPkr).toLocaleString('en-US')} per 24K tola based on live USD/PKR)` : ''
      }.`;
      speakUrduSummary = `Is waqt sone ki live qeemat ${xauUsd.toFixed(2)} dollar fi ounce hai.`;
    } else {
      return {
        kind: 'gold',
        status: 'unavailable',
        title: 'Live Gold Price',
        summary: 'Unable to verify live gold market feed right now. No unverified estimates are shown.',
        speakUrduSummary: 'Is waqt sone ki live qeemat dastiyab nahi hai.',
        provider,
        updatedAt: nowIso,
        timeframe,
        metrics,
        error: 'Live XAU/USD market feed unreachable.',
      };
    }

    return {
      kind: 'gold',
      status,
      title: 'Live Gold Telemetry (XAU/USD)',
      summary,
      speakUrduSummary,
      provider,
      sourceUrl,
      updatedAt: nowIso,
      timeframe,
      unit: 'USD/oz',
      metrics,
      series,
    };
  }

  // 3. Crypto & Multi-Market Snapshot (BTC / ETH)
  try {
    const coins = await fetchJsonWithTimeout<
      Array<{ id: string; symbol: string; current_price: number; price_change_percentage_24h?: number; sparkline_in_7d?: { price?: number[] } }>
    >(
      'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bitcoin,ethereum,solana&order=market_cap_desc&sparkline=true&price_change_percentage=24h',
      5500
    );
    for (const c of coins) {
      metrics.push({
        label: c.symbol.toUpperCase() + ' / USD',
        value: `$${c.current_price.toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
        sublabel:
          typeof c.price_change_percentage_24h === 'number'
            ? `${c.price_change_percentage_24h >= 0 ? '+' : ''}${c.price_change_percentage_24h.toFixed(2)}% (24h)`
            : undefined,
      });
    }
    const btc = coins.find((c) => c.id === 'bitcoin');
    if (btc?.sparkline_in_7d?.price?.length) {
      const prices = btc.sparkline_in_7d.price;
      const step = Math.max(1, Math.floor(prices.length / 16));
      series = prices
        .filter((_, idx) => idx % step === 0)
        .map((p, idx) => ({ label: `T-${16 - idx}`, value: Number(p.toFixed(0)) }));
    }
    if (coins.length > 0) status = 'live';
    summary = btc
      ? `Live Markets: BTC $${btc.current_price.toLocaleString('en-US')}${usdToPkr ? `, USD/PKR ${usdToPkr.toFixed(2)}` : ''}.`
      : 'Live market rates updated.';
    speakUrduSummary = btc
      ? `Bitcoin ki live qeemat ${Math.round(btc.current_price)} dollar hai.`
      : 'Live market rates update ho gaye hain.';
  } catch {
    if (!metrics.length) {
      return {
        kind: 'markets',
        status: 'unavailable',
        title: 'Live Market Feed',
        summary: 'Live market feeds are temporarily unavailable.',
        speakUrduSummary: 'Live market data is waqt dastiyab nahi hai.',
        provider,
        updatedAt: nowIso,
        timeframe,
        metrics: [],
        error: 'Market endpoints unreachable.',
      };
    }
  }

  return {
    kind: 'markets',
    status,
    title: 'Live Financial & Market Telemetry',
    summary,
    speakUrduSummary,
    provider,
    sourceUrl,
    updatedAt: nowIso,
    timeframe,
    unit: 'USD',
    metrics,
    series,
  };
}

export interface IntelResearchSource {
  title: string;
  url: string;
  snippet: string;
  source: string;
}

export interface LiveResearchResponse {
  status: IntelStatus;
  query: string;
  summary: string;
  sources: IntelResearchSource[];
  updatedAt: string;
  error?: string;
}

export async function fetchLiveWebResearch(rawQuery: string): Promise<LiveResearchResponse> {
  const nowIso = new Date().toISOString();
  const cleanQuery = (rawQuery || '')
    .replace(/\b(search\s+(?:the\s+)?(?:internet|web)|research\s+(?:about|on)?|google|find\s+info\s+on)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanQuery) {
    return {
      status: 'unavailable',
      query: rawQuery,
      summary: 'A search query is required.',
      sources: [],
      updatedAt: nowIso,
      error: 'Empty search query.',
    };
  }

  const sources: IntelResearchSource[] = [];

  // 1. DuckDuckGo Instant Answer API (free, structured live web knowledge)
  try {
    const ddg = await fetchJsonWithTimeout<{
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      Heading?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    }>(`https://api.duckduckgo.com/?q=${encodeURIComponent(cleanQuery)}&format=json&no_html=1&skip_disambig=1`, 5000);

    if (ddg.AbstractText && ddg.AbstractURL) {
      sources.push({
        title: ddg.Heading || cleanQuery,
        url: ddg.AbstractURL,
        snippet: ddg.AbstractText.slice(0, 420),
        source: ddg.AbstractSource || 'DuckDuckGo Instant Answer',
      });
    }
    if (Array.isArray(ddg.RelatedTopics)) {
      for (const topic of ddg.RelatedTopics.slice(0, 3)) {
        if (topic.Text && topic.FirstURL && topic.FirstURL.startsWith('http')) {
          sources.push({
            title: topic.Text.split(' - ')[0]?.slice(0, 90) || cleanQuery,
            url: topic.FirstURL,
            snippet: topic.Text.slice(0, 260),
            source: 'Web Reference',
          });
        }
      }
    }
  } catch {
    // non-fatal; continue to Wikipedia & News
  }

  // 2. Wikipedia Live Search API (verified encyclopedic facts & direct URLs)
  try {
    const wiki = await fetchJsonWithTimeout<{
      query?: {
        search?: Array<{ title: string; snippet: string; pageid: number }>;
      };
    }>(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&utf8=&format=json&srlimit=3`,
      5000
    );
    for (const item of wiki.query?.search || []) {
      const cleanSnippet = item.snippet.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
      if (item.title && cleanSnippet) {
        sources.push({
          title: `${item.title} — Wikipedia`,
          url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`,
          snippet: cleanSnippet,
          source: 'Wikipedia',
        });
      }
    }
  } catch {
    // non-fatal
  }

  // 3. Google News RSS for recent/current events context
  try {
    const newsRes = await fetchLiveNews(cleanQuery);
    if (newsRes.status === 'live' && newsRes.newsItems?.length) {
      for (const n of newsRes.newsItems.slice(0, 3)) {
        sources.push({
          title: n.title,
          url: n.url,
          snippet: `${n.publisher}${n.publishedAt ? ` (${n.publishedAt})` : ''}`,
          source: n.publisher || 'Google News',
        });
      }
    }
  } catch {
    // non-fatal
  }

  if (sources.length === 0) {
    return {
      status: 'unavailable',
      query: cleanQuery,
      summary: `No live web results could be retrieved for "${cleanQuery}" right now.`,
      sources: [],
      updatedAt: nowIso,
      error: 'Live web search providers returned no results.',
    };
  }

  return {
    status: 'live',
    query: cleanQuery,
    summary: sources
      .slice(0, 4)
      .map((s, idx) => `${idx + 1}. ${s.title}: ${s.snippet}`)
      .join('\n'),
    sources: sources.slice(0, 6),
    updatedAt: nowIso,
  };
}

export async function fetchLiveNews(topic?: string): Promise<LiveIntelResponse> {
  const nowIso = new Date().toISOString();
  const cleanTopic = (topic || 'world technology pakistan business')
    .replace(/\b(news|khabar|khabrein|headlines|latest|today|aaj|ki|batao|dikhao|check)\b/gi, ' ')
    .replace(/[?!.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'top world technology';

  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(cleanTopic)}&hl=en-US&gl=US&ceid=US:en`;
    const xml = await fetchTextWithTimeout(rssUrl, 6000);
    const items: IntelNewsItem[] = [];
    const itemRegex = /<item>([\s\S]*?)<\/item>/g;
    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(xml)) !== null && items.length < 6) {
      const block = match[1];
      const titleRaw = block.match(/<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/);
      const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/);
      const pubDateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);
      const title = (titleRaw?.[1] || titleRaw?.[2] || '').replace(/&amp;/g, '&').trim();
      const url = (linkRaw?.[1] || '').trim();
      const publishedAt = (pubDateRaw?.[1] || '').trim();
      const publisher = (sourceRaw?.[1] || 'Verified News').trim();
      if (title && url.startsWith('http')) {
        items.push({ title, publisher, publishedAt, url });
      }
    }

    if (items.length === 0) {
      throw new Error('No live news items returned.');
    }

    return {
      kind: 'news',
      status: 'live',
      title: `Live News — ${cleanTopic}`,
      summary: `Top ${items.length} verified headlines for "${cleanTopic}":\n` + items.slice(0, 3).map((i, idx) => `${idx + 1}. ${i.title} (${i.publisher})`).join('\n'),
      speakUrduSummary: `Taza tareen khabrein: ${items[0].title}.`,
      provider: 'Google News Live RSS',
      sourceUrl: 'https://news.google.com/',
      updatedAt: nowIso,
      metrics: [{ label: 'Headlines', value: String(items.length), sublabel: 'Verified sources' }],
      newsItems: items,
    };
  } catch (err) {
    return {
      kind: 'news',
      status: 'unavailable',
      title: `News — ${cleanTopic}`,
      summary: 'Live news feed is temporarily unreachable. Please retry shortly.',
      speakUrduSummary: 'Is waqt taza khabron ki feed dastiyab nahi hai.',
      provider: 'Google News Live RSS',
      updatedAt: nowIso,
      metrics: [],
      error: err instanceof Error ? err.message : 'News unavailable',
    };
  }
}

export async function fetchLivePlaces(
  rawQuery: string,
  lat?: number,
  lon?: number
): Promise<LiveResearchResponse> {
  const nowIso = new Date().toISOString();
  const cleanQuery = rawQuery.trim();
  if (!cleanQuery) {
    return {
      status: 'unavailable',
      query: '',
      summary: 'A place query is required.',
      sources: [],
      updatedAt: nowIso,
    };
  }

  const normalizedPlaceQuery =
    cleanQuery
      .replace(/\b(find|search|show|me|the|best|top|good|nearby|near|around|close to|places|for|where is)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim() || cleanQuery;

  try {
    const viewboxParam =
      typeof lat === 'number' && typeof lon === 'number'
        ? `&viewbox=${lon - 0.15},${lat + 0.15},${lon + 0.15},${lat - 0.15}&bounded=0`
        : '';
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(
      normalizedPlaceQuery
    )}${viewboxParam}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'SENTEX-AI-CommandCenter/2.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      throw new Error(`Nominatim HTTP ${res.status}`);
    }
    const data = (await res.json()) as Array<{
      display_name?: string;
      name?: string;
      lat?: string;
      lon?: string;
    }>;

    const sources: IntelResearchSource[] = (Array.isArray(data) ? data : [])
      .filter((item) => item.display_name && item.lat && item.lon)
      .map((item) => ({
        title: item.name || item.display_name!.split(',')[0],
        snippet: `${item.display_name} (${Number(item.lat).toFixed(4)}, ${Number(item.lon).toFixed(4)})`,
        url: `https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lon}#map=16/${item.lat}/${item.lon}`,
        source: 'OpenStreetMap Nominatim',
      }));

    if (sources.length === 0) {
      const webFallback = await fetchLiveWebResearch(cleanQuery);
      if (webFallback.status === 'live' && webFallback.sources.length > 0) {
        return webFallback;
      }
      return {
        status: 'unavailable',
        query: cleanQuery,
        summary: `No verified map locations matched "${cleanQuery}".`,
        sources: [],
        updatedAt: nowIso,
      };
    }

    return {
      status: 'live',
      query: cleanQuery,
      summary: sources
        .map((s, idx) => `${idx + 1}. ${s.title} — ${s.snippet}`)
        .join('\n'),
      sources,
      updatedAt: nowIso,
    };
  } catch {
    const webFallback = await fetchLiveWebResearch(cleanQuery);
    if (webFallback.status === 'live' && webFallback.sources.length > 0) {
      return webFallback;
    }
    return {
      status: 'unavailable',
      query: cleanQuery,
      summary: `Map place lookup for "${cleanQuery}" is currently unreachable.`,
      sources: [],
      updatedAt: nowIso,
    };
  }
}

