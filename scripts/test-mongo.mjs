import mongoose from "mongoose";
const uri = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/panther_visuals";
const maskedUri = uri.replace(/\/\/[^:]+:[^@]+@/, "//<credentials>@");
console.log("Connecting to:", maskedUri);
mongoose.set("bufferCommands", false);
await mongoose.connect(uri, {
  serverSelectionTimeoutMS: 8000,
  socketTimeoutMS: 20000,
});
console.log("MongoDB connected");
