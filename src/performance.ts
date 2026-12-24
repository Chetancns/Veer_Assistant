export type MetricName = 'transcription' | 'first-text' | 'first-speech' | 'text-to-speech' | 'response' | 'memory-delay'
export type Measurements = Partial<Record<MetricName, number[]>>

export function addMeasurement(measurements: Measurements, name: MetricName, milliseconds: number): Measurements {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) throw new Error('Invalid latency measurement.')
  return { ...measurements, [name]: [...(measurements[name] ?? []), milliseconds].slice(-50) }
}

export function summarizeMeasurements(values: number[]): { count: number; median: number; p95: number } | undefined {
  if (!values.length) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  return {
    count: sorted.length,
    median: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
  }
}
