import { describe, expect, it } from 'vitest'
import { addMeasurement, summarizeMeasurements } from '../src/performance'
import type { Measurements } from '../src/performance'

describe('local latency measurements', () => {
  it('keeps bounded samples and summarizes their median and tail', () => {
    let measurements: Measurements = {}
    for (let value = 1; value <= 60; value++) measurements = addMeasurement(measurements, 'first-text', value)
    expect(summarizeMeasurements(measurements['first-text'] ?? [])).toEqual({ count: 50, median: 35, p95: 58 })
    expect(summarizeMeasurements([])).toBeUndefined()
    expect(() => addMeasurement(measurements, 'response', NaN)).toThrow('Invalid latency')
  })
})
