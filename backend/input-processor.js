// input-processor.js

class InputProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.inputSampleRate = options.processorOptions.inputSampleRate;
    this.targetSampleRate = options.processorOptions.targetSampleRate;
    this.resampleRatio = this.inputSampleRate / this.targetSampleRate;
    this.buffer = [];
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    if (input.length === 0) {
      return true;
    }

    const inputData = input[0]; // Mono channel
    this.buffer.push(...inputData);

    const result = [];
    let nextPos = 0;
    while (nextPos < this.buffer.length) {
      const index = Math.floor(nextPos);
      if (index < this.buffer.length) {
        result.push(this.buffer[index]);
      }
      nextPos += this.resampleRatio;
    }

    this.buffer = this.buffer.slice(
      Math.floor(
        nextPos - (this.buffer.length - result.length) * this.resampleRatio
      )
    );

    if (result.length > 0) {
      this.port.postMessage(new Float32Array(result));
    }

    return true;
  }
}

registerProcessor("input-processor", InputProcessor);
