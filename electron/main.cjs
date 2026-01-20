const { app, BrowserWindow, dialog, ipcMain, protocol } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { pathToFileURL } = require("node:url");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: "#0c111a",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (app.isPackaged) {
    const indexPath = path.join(__dirname, "../dist/index.html");
    win.loadFile(indexPath);
  } else {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  }
};

app.whenReady().then(() => {
  protocol.registerStreamProtocol("media", async (request, callback) => {
    let urlPath = request.url.replace(/^media:\/\//, "");
    urlPath = decodeURIComponent(urlPath);

    // Ensure leading slash for absolute paths
    if (!urlPath.startsWith("/")) {
      urlPath = "/" + urlPath;
    }

    // Fix case sensitivity: browser lowercases the URL, but macOS paths are case-sensitive
    if (process.platform === "darwin" && urlPath.startsWith("/users/")) {
      urlPath = "/Users" + urlPath.slice(6);
    }

    const filePath = urlPath;
    const ext = path.extname(filePath).toLowerCase();
    const mimeType =
      {
        ".mp4": "video/mp4",
        ".mov": "video/quicktime",
        ".m4v": "video/x-m4v",
        ".webm": "video/webm",
      }[ext] || "application/octet-stream";

    try {
      if (process.env.FJ_DEBUG_MEDIA) {
        console.log("[media] request", request.url, "->", filePath);
      }
      const stat = await fsp.stat(filePath);
      const range = request.headers.Range || request.headers.range;
      let start = 0;
      let end = stat.size - 1;
      let statusCode = 200;
      const headers = {
        "Content-Type": mimeType,
        "Accept-Ranges": "bytes",
      };

      if (range) {
        const match = /bytes=(\d+)-(\d+)?/.exec(range);
        if (match) {
          start = Number(match[1]);
          end = match[2] ? Number(match[2]) : end;
          statusCode = 206;
          headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
        }
      }

      headers["Content-Length"] = String(end - start + 1);
      const stream = fs.createReadStream(filePath, { start, end });
      callback({ statusCode, headers, data: stream });
    } catch (error) {
      if (process.env.FJ_DEBUG_MEDIA) {
        console.error("[media] error", error);
      }
      callback({ statusCode: 404 });
    }
  });
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("dialog:openCsv", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("dialog:openVideo", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "Video", extensions: ["mp4", "mov", "m4v", "webm"] }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("fs:readFile", async (_event, filePath) => {
  if (!filePath) return null;
  return fsp.readFile(filePath, "utf-8");
});

ipcMain.handle("fs:readJsonFile", async (_event, filePath) => {
  if (!filePath) return null;
  try {
    const content = await fsp.readFile(filePath, "utf-8");
    return JSON.parse(content);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
});

ipcMain.handle("fs:writeJsonFile", async (_event, filePath, data) => {
  if (!filePath) return false;
  try {
    await fsp.writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
    return true;
  } catch (error) {
    console.error("[fs:writeJsonFile] error:", error);
    return false;
  }
});

ipcMain.handle("fs:toFileUrl", async (_event, filePath) => {
  if (!filePath) return null;
  return pathToFileURL(filePath).toString();
});

ipcMain.handle("fs:toMediaUrl", async (_event, filePath) => {
  if (!filePath) return null;
  const encoded = filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const url = `media://${encoded}`;
  console.log("[toMediaUrl] input:", filePath);
  console.log("[toMediaUrl] output:", url);
  return url;
});
