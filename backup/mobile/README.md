# 手机版代码备份

光印 LightMark 1.0 的手机版已从应用中删除，包括自适应手机布局、触控手势和手机局域网入口。删除前的代码备份在这个目录，对应提交 `28d31a3`。

## 内容

- `lightmark-with-mobile-28d31a3.zip`：删除前的完整源码快照，不含 `node_modules` 和 `dist`。解压后执行 `npm ci` 和 `npm run build`，即可得到带手机版的 `dist/index.html`。
- `restore-mobile.patch`：把手机版代码恢复到当前代码上的补丁，不含 `dist`。

手机版代码分散在下面这些文件里，快照中都可以直接查看：

| 文件 | 手机版内容 |
| --- | --- |
| `mobile.mjs`、`package.json` | `npm run mobile`，在局域网内把页面提供给手机浏览器 |
| `src/main.tsx` | 屏幕宽度断点、底部工具栏、抽屉面板、返回按钮、横滑切换模板 |
| `src/Stage.tsx` | 双指缩放、横滑、触控专属的命中范围 |
| `src/Library.tsx`、`src/Inspector.tsx` | `mobile` 属性、关闭按钮、手机标签页 |
| `src/style.css`、`src/inspector.css`、`src/dialogs.css` | 手机布局的媒体查询、`.lmi-mobile`、刘海屏安全区 |
| `index.html` | 手机 viewport 配置 |
| `tests/smoke.mjs`、`tests/interaction.mjs` | 两个手机端测试用例 |
| `README.txt` | 第四节的手机操作说明，第五节“在手机浏览器中使用” |

## 恢复

当前代码与删除时相差不大时，补丁可以直接应用：

```sh
git apply backup/mobile/restore-mobile.patch
npm run build
```

代码改动较多、补丁无法应用时，按文件从提交中取回：

```sh
git checkout 28d31a3 -- src/main.tsx src/Stage.tsx
```

查看删除前的完整实现，或对照两者差异：

```sh
unzip backup/mobile/lightmark-with-mobile-28d31a3.zip -d /tmp/lightmark-mobile
git diff 28d31a3
```
