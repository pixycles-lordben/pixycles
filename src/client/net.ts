import type { ClientMessage, ServerMessage } from "../shared/protocol.js";

/** Thin wrapper around the WebSocket connection to the game server. */
export class Net {
  private constructor(private readonly ws: WebSocket) {}

  static connect(
    onMessage: (m: ServerMessage) => void,
    /** code 4000 = replaced by the server (the same session was continued elsewhere). */
    onClose: (code: number) => void,
    url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`,
  ): Promise<Net> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      let opened = false;
      ws.onopen = () => {
        opened = true;
        resolve(new Net(ws));
      };
      ws.onmessage = (e) => {
        if (typeof e.data === "string") onMessage(JSON.parse(e.data) as ServerMessage);
      };
      ws.onclose = (e) => {
        if (opened) onClose(e.code);
        else reject(new Error("No connection to the server"));
      };
    });
  }

  get open(): boolean {
    return this.ws.readyState === WebSocket.OPEN;
  }

  send(msg: ClientMessage): void {
    if (this.open) this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.ws.close();
  }
}
