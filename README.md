# 飲食紀錄

用文字、圖片或拍照記錄飲食，追蹤體重體脂，並一鍵複製 Prompt 給 AI 分析。純靜態網站，可放在 GitHub Pages。

## 上線

1. 把這個專案推到 GitHub。免費帳號的 Pages 需要 Public 儲存庫；這裡只有程式碼，沒有你的紀錄。
2. 儲存庫 **Settings → Pages**，Source 選 **Deploy from a branch**，Branch 選 `main`、`/ (root)`，按 Save。
3. 等一兩分鐘，打開 `https://<你的帳號>.github.io/<儲存庫名稱>/`。

## 設定同步（做一次）

1. 建立**另一個** Private 儲存庫，名稱 `diet-data`。
2. 建立 [Fine-grained token](https://github.com/settings/personal-access-tokens/new)：
   - Repository access：Only select repositories → `diet-data`
   - Permissions → Repository permissions → Contents：Read and write
   - 到期後需重新產生，並在每台裝置重新連線。
3. 在網站「設定」貼上 token，按「連線並同步」。
4. 其他裝置：在第一台按「複製連線碼」，貼到其他裝置的同一個欄位。

iPhone／iPad 請先用 Safari「加入主畫面」，再從主畫面打開並連線。主畫面版和 Safari 的資料是分開的，而且 Safari 可能會清掉久未使用網站的資料。

## 匯入量測檔

「設定 → 匯入量測檔」可一次帶入多筆體脂量測（JSON）。只需在一台裝置匯入，其他裝置會同步到。這類檔案含個人健康資料，請勿放進這個公開儲存庫。

## 需要知道的事

- 沒網路也能記錄，連上後自動同步。開著網站時約每分鐘檢查一次，也可以按右上角的同步狀態立即同步。
- 同一筆紀錄在兩台裝置都改過時，保留較晚的修改。
- token 存在各裝置的瀏覽器裡。不要在公用電腦連線；裝置遺失時，到 GitHub 撤銷 token。
- 同一個 `<帳號>.github.io` 底下的其他網頁和本站共用瀏覽器儲存空間，請不要在那裡放不信任的程式。
- 刪除的紀錄和照片仍會留在 `diet-data` 的 Git 歷史裡。要徹底清除，需刪除該儲存庫。
- 照片會縮到長邊 1280px，並移除 GPS 等資訊。

## 本機執行

```bash
python3 -m http.server 8000
```
