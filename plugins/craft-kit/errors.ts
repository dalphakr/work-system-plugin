/** The app could not start in this frame, such as without WebGPU or WebGL 2. */
export class EngineFailure extends Error {}

/** The app could not read the file. The message is the app's reason. */
export class OpenFailure extends Error {}
