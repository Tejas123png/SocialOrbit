const app = require("./app");
const { startScheduler } = require("./services/scheduler");

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`[SERVER] Running at http://localhost:${PORT} | env=${process.env.NODE_ENV || "development"}`);
  startScheduler();
});
