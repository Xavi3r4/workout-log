# 健身紀錄

手機、平板、電腦都能用的訓練與體脂紀錄網站。純靜態網頁，放在 GitHub Pages；資料存在你自己的**私人** repo。

## 上線
這個 repo 要設為 Public（免費帳號的 GitHub Pages 需要）。到 Settings → Pages，Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾 `/ (root)`，按 Save。
裡面只有程式碼，**不要把你的紀錄檔放進來**。

## 同步
1. 建立另一個私人 repo，例如 `workout-data`（空的就好）。
2. 建立 Fine-grained token：只勾 `workout-data`，權限 Contents 設 Read and write。
3. 在網站的「設定」填入兩者。其他裝置用「複製設定碼」連接。

Token 只存在各裝置的瀏覽器，並只送往 api.github.com。Token 到期後重新產生一組再連接即可，資料不會消失。
沒有網路時照樣能記，恢復連線後自動合併；同一筆在兩台裝置都改過時，以較晚儲存的為準。

## 開發
```bash
npm start
```
```bash
npm test
```
字型 Barlow Condensed 採 SIL OFL 1.1 授權，見 `fonts/LICENSE.txt`。
