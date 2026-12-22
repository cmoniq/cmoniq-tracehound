/**
 * The preload that closes every runtime network door of a tracehound test child process.
 *
 * Patching prototype methods and `globalThis.fetch` keeps static ESM imports (such as
 * transitive workspace dependencies importing `node:net`) linkable while failing loudly
 * the moment any code attempts to open a TCP/IPC/TLS socket, HTTP(S) request, UDP socket,
 * or `fetch` call during `export-diagnostics`.
 */
import dgram from "node:dgram"
import http from "node:http"
import https from "node:https"
import { register } from "node:module"
import net from "node:net"
import tls from "node:tls"

register("./offline-hooks.js", import.meta.url)

const deny = (): never => {
  throw new Error("the export of tracehound made a network call")
}

net.Socket.prototype.connect = deny as typeof net.Socket.prototype.connect
http.ClientRequest.prototype.end = deny as typeof http.ClientRequest.prototype.end
http.request = deny as typeof http.request
http.get = deny as typeof http.get
https.request = deny as typeof https.request
https.get = deny as typeof https.get
tls.connect = deny as typeof tls.connect
dgram.Socket.prototype.bind = deny as typeof dgram.Socket.prototype.bind
dgram.Socket.prototype.send = deny as typeof dgram.Socket.prototype.send
globalThis.fetch = deny as typeof globalThis.fetch
