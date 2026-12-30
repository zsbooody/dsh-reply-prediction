# dsh-reply-prediction

Inline reply prediction with `Tab` completion for **DeepSeek Harness** (Desktop & Web).

为 **DeepSeek Harness**（桌面版与网页版）提供输入框内灰色回复预测与 `Tab` 键补全。

## Features / 功能特点

- **Inline ghost preview / 框内灰字预览**：Uses DeepSeek Harness's native `conversation.input.placeholder` slot to display a muted reply suggestion directly inside the empty composer with a `Tab` badge.
- **Keyboard-first / 键盘优先**：Press `Tab` to insert the suggestion into the editable draft (never auto-sends). Press `Esc`, start typing, or start IME composition to dismiss it.
- **New replies only / 仅新回复触发**：Triggers automatically after an assistant turn completes in the active session while the composer is empty (no draft, attachments, references, or queued messages). Opening historical sessions or restarting the app will not trigger predictions.
- **Zero UI clutter / 无多余按钮**：Enabled by default with no extra buttons in the composer toolbar.
- **Zero runtime dependencies / 零外部依赖**：Pure ESM host + browser bundle with no build step or native addons.

## Compatibility / 兼容性

- **DeepSeek Harness `>= 0.4.0-rc.1`** (requires the `conversation.input.placeholder` slot).
- Works on both **DeepSeek Harness Desktop** and **`dsh web`**.

## Install / 安装

### DeepSeek Harness Desktop (GUI)

1. Open **Plugins → Add plugin**（插件 → 添加插件）.
2. Enter `github:zsbooody/dsh-reply-prediction` (or the `.tgz` release asset URL from [Releases](https://github.com/zsbooody/dsh-reply-prediction/releases)).
3. Click **Install**, enable the plugin, and fully restart DeepSeek Harness.

### Command Line (`dsh web` or custom profile)

```sh
dsh plugin --profile web add github:zsbooody/dsh-reply-prediction
```

Or install from a release tarball:

```sh
dsh plugin --profile web add https://github.com/zsbooody/dsh-reply-prediction/releases/download/v0.1.0/dsh-reply-prediction-0.1.0.tgz
```

Restart `dsh` after installation so the host route `/api/reply-prediction` is loaded.

## Configuration / 配置

Default `cordis.patch.yml` options (can be overridden in your profile's `cordis.patch.yml`):

```yaml
- id: reply-prediction
  name: dsh-reply-prediction
  config:
    enabled: true
    timeoutMs: 30000
    maxChars: 180
```

## Privacy & Cost / 隐私与费用说明

- Each prediction calls the model & provider most recently used in the current session through DeepSeek Harness's built-in `llm` service, which may incur extra token usage.
- Reads at most the last 6 text messages (up to the trailing 1,500 characters each), provides no tools, and never mutates session history.
- If a prediction fails or times out, the default placeholder remains intact.

## Development / 开发与测试

```sh
npm test
```

## License

[MIT](./LICENSE)
