import app from "./app.js";
import { env } from "./config/env.js";
import { connectDB } from "./config/db.js";

connectDB().then(() => {
  app.listen(env.PORT, () => {
    console.log(`Bechedaw server running on http://localhost:${env.PORT}`);
  });
});