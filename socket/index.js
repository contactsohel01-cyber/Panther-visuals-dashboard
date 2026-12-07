import { Server } from "socket.io";
import { sessionMiddleware } from "../config/session.js";
import { User } from "../models/User.js";

let _io;

export function initSocket(server) {
  _io = new Server(server);

  // Reuse the exact HTTP session middleware so Socket.IO connections are
  // authenticated by the same cookie/session as the rest of the app.
  _io.engine.use(sessionMiddleware);

  _io.on("connection", async (socket) => {
    const userId = socket.request.session?.userId;
    if (!userId) {
      socket.disconnect(true);
      return;
    }

    try {
      const user = await User.findById(userId).select("_id role isActive").lean();
      if (!user || user.isActive === false) {
        socket.disconnect(true);
        return;
      }

      // Room membership is derived only from the authenticated session. Client
      // supplied user/role joins are no longer accepted, closing the previous
      // arbitrary-room subscription hole.
      socket.data.user = { id: String(user._id), role: user.role };
      socket.join(`user:${user._id}`);
      socket.join(`role:${user.role}`);
    } catch (err) {
      console.error("Socket authentication error:", err.message);
      socket.disconnect(true);
    }
  });
}

export function getIO() {
  return _io;
}
