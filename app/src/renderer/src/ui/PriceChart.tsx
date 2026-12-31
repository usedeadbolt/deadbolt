import { useEffect, useRef } from "react";
import { CandlestickSeries, ColorType, createChart, CrosshairMode, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import type { Candle, CandleInterval } from "@shared/ipc";

// The perps price chart (TradingView's lightweight-charts), styled with Deadbolt's tokens: square, flat, Geist Mono
// axis labels, green/red candles from the status colours. Live candles arrive from Hyperliquid's websocket.
const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

export function PriceChart({ coin, interval, height = 320 }: { coin: string; interval: CandleInterval; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);

  useEffect(() => {
    const el = box.current!;
    const c = createChart(el, {
      height,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: css("--color-text-subtlest"), fontFamily: "Geist Mono, monospace", fontSize: 11, attributionLogo: false },
      grid: { vertLines: { color: css("--gray-3") }, horzLines: { color: css("--gray-3") } },
      rightPriceScale: { borderColor: css("--gray-4") },
      timeScale: { borderColor: css("--gray-4"), timeVisible: true, secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: css("--gray-6"), labelBackgroundColor: css("--gray-4") }, horzLine: { color: css("--gray-6"), labelBackgroundColor: css("--gray-4") } },
    });
    const up = css("--color-text-success"), down = css("--color-text-danger");
    series.current = c.addSeries(CandlestickSeries, { upColor: up, downColor: down, borderUpColor: up, borderDownColor: down, wickUpColor: up, wickDownColor: down });
    chart.current = c;
    return () => {
      c.remove();
      chart.current = null;
      series.current = null;
    };
  }, [height]);

  useEffect(() => {
    let live = true;
    const toBar = (k: Candle) => ({ time: Math.floor(k.t / 1000) as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c });
    void window.deadbolt.invoke("perps:candles", { coin, interval }).then((r) => {
      if (!live || !r.ok || !series.current) return;
      series.current.setData(r.candles.map(toBar));
      chart.current?.timeScale().fitContent();
    });
    void window.deadbolt.invoke("perps:watch", { coin, interval });
    const off = window.deadbolt.on("perps:candle", (k) => {
      if (k.coin !== coin || k.interval !== interval || !series.current) return;
      try {
        series.current.update(toBar(k));
      } catch {
        /* an older candle arriving late */
      }
    });
    return () => {
      live = false;
      off();
    };
  }, [coin, interval]);

  return <div ref={box} role="img" aria-label={`${coin} price chart`} style={{ height }} />;
}
