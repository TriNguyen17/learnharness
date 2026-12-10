// Cầu nối tối thiểu giữa giao diện và app desktop; không lộ Node cho trang web.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("lh", {
  desktop: true,
  /** Mở cửa sổ Chrome nhỏ để nghe tiếng Việt; trả chữ nhận được, hoặc null nếu hủy. */
  listen: () => ipcRenderer.invoke("lh:listen"),
  /** Hủy phiên nghe đang mở (bấm lại nút micro). */
  cancelListen: () => ipcRenderer.invoke("lh:cancelListen"),
});
