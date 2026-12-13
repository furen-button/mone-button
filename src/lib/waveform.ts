export type WaveformPeaks = {
  width: number
  mins: Float32Array
  maxes: Float32Array
  // 正規化済みで音量が小さいクリップでも形が読めるよう、最大振幅で縦方向を揃える。
  peak: number
}

export function buildWaveformPeaks(buffer: AudioBuffer, width: number): WaveformPeaks {
  const channelData = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index))
  const mins = new Float32Array(width)
  const maxes = new Float32Array(width)
  const samplesPerPixel = Math.max(1, Math.ceil(buffer.length / width))

  for (let x = 0; x < width; x += 1) {
    const start = x * samplesPerPixel
    const end = Math.min(buffer.length, start + samplesPerPixel)
    let min = 1
    let max = -1

    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
      let mixed = 0
      for (const channel of channelData) {
        mixed += channel[sampleIndex] ?? 0
      }
      mixed /= Math.max(channelData.length, 1)
      min = Math.min(min, mixed)
      max = Math.max(max, mixed)
    }

    mins[x] = min
    maxes[x] = max
  }

  let peak = 0
  for (let x = 0; x < width; x += 1) {
    peak = Math.max(peak, Math.abs(mins[x]), Math.abs(maxes[x]))
  }

  return { width, mins, maxes, peak: Math.max(peak, 1e-4) }
}

