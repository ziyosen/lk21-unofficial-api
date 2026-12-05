const app = require("./server-app");
const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => {
    console.log("Server is running on http://localhost:" + PORT);
});
server.on("error", (err) => {
    console.error("[server] listen gagal di port " + PORT + ": " + err.code + " " + err.message);
    process.exit(1);
});
