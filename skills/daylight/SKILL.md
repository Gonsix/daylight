---
name: daylight
description: 予定・イベント・タスク・TODOを追加（登録）するときに必ず使う。「予定を追加して」「明日14時に会議を入れて」「カレンダーに入れといて」「タスクを追加して」「〜までにやることを登録して」などの依頼が対象。まずObsidian CLIのDaylightコマンド（obsidian daylight:add-event / daylight:add-task）で登録し、CLIが使えない場合だけDaylightのテンプレートからノートを作る。コーディング作業中の進捗管理用TODOや、プログラムの定期実行には使わない。
---

# Daylightに予定・タスクを登録する

## 優先順位

1. **Obsidian CLIのDaylightコマンド**。必ず最初に試す。画面から作った場合と同じノートになり、Googleにも同期される。
2. **テンプレートからノートを作成**。CLIが使えないと確認できた場合だけ使う。Googleには自動で同期されない。

GoogleカレンダーのAPIやコネクタ、Macのカレンダーなど、ほかの方法では登録しない。ユーザーが登録先を指定した場合は、それに従う。

CLIの結果によって次の行動を決める。**CLIは失敗しても終了コードが0になることがあるので、出力で判定する。**

| CLIの結果 | 次の行動 |
| --- | --- |
| `"created"`を含むJSON | 成功。テンプレートでは作らない |
| `Command "daylight:…" not found`、`obsidian`コマンドがない、Obsidianに接続できない | Obsidianの起動とDaylightの有効化を確かめて1回だけ再実行する。だめなら手順2へ |
| `Vault not found` | `obsidian vaults`で名前を確かめて再実行する |
| その他の`Error:`（値やプロジェクト名の誤りなど） | 何も作成されていない。値を直してCLIで再実行する。**手順2へ進まない** |
| タイムアウトなどで結果が不明 | 同じノートができていないか`Tasks`・`Events`フォルダを確認する。なければ再実行する |

## 登録する内容を決める

- 決まった日時に行われること（会議、外出、旅行）→ **予定**
- やること、締切があること → **タスク**（開始・終了時刻は持てない）

「明日」「来週火曜」などは、`date "+%Y-%m-%d %A"`で今日の日付を確かめてから計算する。

| 状況 | 対応 |
| --- | --- |
| 予定の日付か開始時刻が不明で、終日とも言えない | 登録前に質問する |
| 予定の終了時刻がない | 開始の1時間後にし、そのことを報告する |
| タスクの日付を言われていない | 予定日も締切も空にする。質問しない |
| 「金曜までに」など締切だけ言われた | `due`だけ指定する。時刻は補わない |
| 「明日やる」など取り組む日を言われた | `date`だけ指定する |
| プロジェクト、リマインダー、状態 | 言われたときだけ指定する |
| 場所、URL、参加者 | `memo`に入れる（Googleには送られない） |

## 手順1: Obsidian CLI

Obsidian 1.12.2以降でCLIを有効にし、Obsidianを起動しておく必要がある。

```sh
# 予定
obsidian daylight:add-event title="定例会議" date=2027-01-05 start=14:00 end=15:30 format=json
# 日をまたぐ予定
obsidian daylight:add-event title="夜行バス" start="2027-01-05 22:00" end="2027-01-06 06:00" format=json
# 終日の予定（endは最終日。その日を含む）
obsidian daylight:add-event title="旅行" all-day start=2027-01-05 end=2027-01-07 format=json
# タスク
obsidian daylight:add-task title="レポートを書く" date=2027-01-05 due="2027-01-08 18:00" project="Webサイト" format=json
# 日付を言われていないタスク
obsidian daylight:add-task title="本棚を整理する" format=json
```

Vaultが複数ある場合は、`obsidian`の直後に`vault="Vault名"`を付ける。複数登録するときは1件ずつ実行する。

| パラメータ | 対象 | 値 | 省略時 |
| --- | --- | --- | --- |
| `title` | 両方 | 120文字以内。`\ / : * ? " < > \| # ^ [ ]`と末尾の`.`は不可 | 必須 |
| `date` | 両方 | `YYYY-MM-DD`、`today`、`tomorrow`。タスクは`none`も可 | タスクは未定、予定は今日 |
| `start` | 予定 | `HH:MM`または`"YYYY-MM-DD HH:MM"`。終日では日付 | 09:00 |
| `end` | 予定 | `start`と同じ形式。終日では最終日 | 1時間後。終日では開始日 |
| `all-day` | 予定 | 値なし | オフ |
| `reminders` | 予定 | 開始何分前か（`10,60`など）、または`none` | Daylightの設定値 |
| `due` | タスク | `YYYY-MM-DD`または`"YYYY-MM-DD HH:MM"`、`today`、`tomorrow` | なし |
| `status` | タスク | `todo`、`on_going`、`done`、`on_hold`、`cancelled` | `todo` |
| `parent` | タスク | 未完了の親タスクのタイトルまたはパス | なし |
| `project` | 両方 | 進行中のプロジェクトのタイトルまたはパス | なし |
| `memo` | 両方 | テキスト。`\n`で改行 | なし |
| `google` | 両方 | `true`、`false` | Google接続中は`true` |
| `format` | 両方 | `text`、`json` | `text` |

- 空白を含む値は引用符で囲む。`date`と、日付を含む`start`は同時に指定しない。
- 最新の仕様は`obsidian help daylight:add-event`と`obsidian help daylight:add-task`で確認できる。
- `No active project matches …`には進行中のプロジェクト一覧が付く。明らかに同じものがなければユーザーに確認する。プロジェクトを勝手に作らない。
- `Several … match …`には候補のパスが付く。選べなければユーザーに確認する。

出力の`google`は、`queued`が送信待ち（同期完了ではない）、`off`が`google=false`による送信なし、`not connected`がGoogle未接続を表す。

## 手順2: テンプレートから作成

### 場所を確かめる

Vaultの`.obsidian/plugins/daylight/data.json`にある`rootFolder`がDaylightのフォルダ。なければ`Daylight`。以下では`<root>`と書く。

| 種類 | テンプレート | 保存先 |
| --- | --- | --- |
| タスク | `<root>/Templates/Task.md` | `<root>/Tasks/タイトル YYYY-MM-DD.md`（予定日。なければ`タイトル TBD.md`） |
| 予定 | `<root>/Templates/Event.md` | `<root>/Events/タイトル YYYY-MM-DD.md`（開始日） |

同名のファイルがあれば、同じ内容の登録済みノートでないか確かめる。別物なら末尾に` 1`、` 2`を付ける。**既存のファイルは上書きしない。** テンプレート自体も変更しない。タイトルに使えない文字は手順1と同じ。

### ノートを作る

テンプレートを毎回読み、その項目と本文を引き継いで新しいノートを書く。

1. `<% "---" %>`は`---`に、`<% tp.file.creation_date("YYYY-MM-DD") %>`は今日の日付に置き換える。それ以外の`<% … %>`があれば作成をやめ、ユーザーに伝える。
2. `created at`を今日の日付にする。`created at :`のようにコロンの前に空白があれば取り除く。
3. `tags`に`task`か`event`のどちらか一方を入れ、空の項目は除く。
4. `daylight_id`に`uuidgen | tr -d '-' | tr 'A-F' 'a-f'`の結果を入れる。ノートごとに新しく作る。
5. 下の項目を設定する。テンプレートになければ追加し、値がないものは空にする。
6. 古いテンプレートに残る項目を除く。タスクは`schedule_start`、`schedule_end`、`task_start`、`task_end`、予定は`status`。

| 項目 | タスク | 予定 |
| --- | --- | --- |
| `target_date` | 予定日 `YYYY-MM-DD` | 開始日 `YYYY-MM-DD` |
| `due` | `YYYY-MM-DD`または`YYYY-MM-DDTHH:MM:00` | — |
| `schedule_start` / `schedule_end` | — | `YYYY-MM-DDTHH:MM:00`。両方必須 |
| `all_day` | — | 終日のときだけ`true` |
| `status` | `todo` | — |
| `project` | `"[[<root>/Projects/プロジェクト名]]"` | 同じ |
| `parent_task` | `"[[<root>/Tasks/親タスクのファイル名]]"` | — |
| `reminder_minutes` | — | 指定されたときだけ`[60, 10]`など |
| `reminders_enabled` | — | 通知しないときだけ`false` |

- **終日の`schedule_end`は最終日の翌日0時にする。** 1月5〜7日なら`2027-01-05T00:00:00`から`2027-01-08T00:00:00`。
- リンクは引用符で囲み、`.md`を付けない。リンク先のファイルがあることを確かめる。
- この方法ではタスクを`todo`で作る。ほかの状態はDaylightの画面で変えてもらう。作業記録と完了日時は、画面で変更すると正しく付く。
- メモがあれば本文の`## Notes`に`- YYYY-MM-DD メモ`の形で書く。見出しがなければ末尾に作る。

タスクの完成例:

```markdown
---
created at: 2027-01-01
last updated:
tags:
  - task
daylight_id: 7ab354e2a7a54a7ea257cba2d9216a21
status: todo
target_date: 2027-01-05
due: 2027-01-08T18:00:00
project: "[[Daylight/Projects/Webサイト]]"
parent_task:
task_sessions:
completed at:
---
```

予定の完成例:

```markdown
---
created at: 2027-01-01
last updated:
tags:
  - event
daylight_id: 0c1f6b0e5d2b4f6c9a3e8d7b6a5f4e3d
target_date: 2027-01-05
schedule_start: 2027-01-05T14:00:00
schedule_end: 2027-01-05T15:30:00
project:
---

## Notes

- 2027-01-01 会議室A
```

書いたら読み直し、保存先、日時、`daylight_id`を確かめる。テンプレートが見つからない場合は自分で形式を作らず、ユーザーに伝える。

### Googleへの同期

この方法で作ったノートはGoogleに自動で送られない。必要なら、**設定 → Daylight → Google Calendar & Tasks**の**既存ノートを個別に送信**から送れることを伝える。あとからCLIで同じものを登録し直さない。二重登録になる。

## 報告

タイトル、日時、プロジェクトを短く報告する。CLIなら`google`の状態も伝える。テンプレートで作った場合は、CLIが使えなかった理由と、Googleに未送信であることを必ず伝える。

このスキルの対象は追加だけ。ノートのファイルを直接削除してもGoogleの項目は消えないため、削除はDaylightの画面から行ってもらう。
