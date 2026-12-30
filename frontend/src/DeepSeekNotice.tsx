export function DeepSeekNotice({ en }: { en: boolean }) {
  return <p className="field-hint" lang={en ? "en" : "zh-CN"}>
    {en ? "Testing only. Use fictional examples. DeepSeek may use de-identified content for training. "
      : "仅供测试，请使用虚构示例。DeepSeek 可能将去标识化的内容用于训练。"}
    <a href="https://cdn.deepseek.com/policies/zh-CN/deepseek-open-platform-privacy-policy.html"
      target="_blank" rel="noopener noreferrer">{en ? "Privacy policy (Chinese)" : "开放平台隐私政策"}</a>
  </p>;
}
