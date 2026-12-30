const dictionary = {
  en: {
    product: "CarePath Guangzhou",
    home: "Home",
    account: "Account",
    skip: "Skip to main content",
    switchLanguage: "简体中文",
    introduction: "Guangzhou hospital visit support",
    openAccount: "Open my account",
    connection: "Service connection",
    checking: "Checking connection…",
    connected: "Connected",
    unavailable: "Service unavailable",
    retry: "Check again",
    loadingSession: "Checking your session…",
    sessionUnavailable: "We couldn't check your session. Try again.",
    signin: "Sign in",
    createAccount: "Create account",
    creatingAccount: "Creating account…",
    sendCode: "Send verification code",
    sendAgain: "Send another code",
    sendingCode: "Sending code…",
    codeSent: "If this address can be used, check your inbox for a six-digit code.",
    codeSendFailed: "We couldn't send the request. Try again.",
    requestLimited: "Wait before requesting another code.",
    code: "Six-digit verification code",
    email: "Email",
    password: "Password",
    passwordHint: "Use 12 to 128 characters.",
    registrationFailed: "We couldn't create your account. Check your details and code, or try signing in.",
    signingin: "Signing in…",
    invalid: "Check your email and password and try again.",
    signinUnavailable: "Sign-in is unavailable. Try again.",
    sessionMissing: "Your session could not be verified. Check your browser cookie settings and try again.",
    signout: "Sign out",
    signingout: "Signing out…",
    signoutFailed: "Sign-out could not be confirmed. Try again.",
    signedInAs: "Signed in as",
    missingPage: "Page unavailable",
    backHome: "Go to the home page",
  },
  "zh-CN": {
    product: "穗医通行",
    home: "首页",
    account: "账户",
    skip: "跳到主要内容",
    switchLanguage: "English",
    introduction: "广州就医流程服务",
    openAccount: "打开我的账户",
    connection: "服务连接",
    checking: "正在检查连接…",
    connected: "已连接",
    unavailable: "服务暂不可用",
    retry: "重新检查",
    loadingSession: "正在检查登录状态…",
    sessionUnavailable: "暂时无法检查登录状态，请重试。",
    signin: "登录",
    createAccount: "创建账户",
    creatingAccount: "正在创建账户…",
    sendCode: "发送验证码",
    sendAgain: "发送新验证码",
    sendingCode: "正在发送验证码…",
    codeSent: "如果该邮箱可用于注册，请查收六位验证码。",
    codeSendFailed: "暂时无法发送请求，请重试。",
    requestLimited: "请稍候再申请验证码。",
    code: "六位邮箱验证码",
    email: "邮箱",
    password: "密码",
    passwordHint: "请输入 12 至 128 个字符。",
    registrationFailed: "无法创建账户。请核对填写的信息及验证码，或尝试登录。",
    signingin: "正在登录…",
    invalid: "请核对邮箱和密码后重试。",
    signinUnavailable: "暂时无法登录，请重试。",
    sessionMissing: "无法确认登录状态，请检查浏览器 Cookie 设置后重试。",
    signout: "退出登录",
    signingout: "正在退出…",
    signoutFailed: "无法确认退出状态，请重试。",
    signedInAs: "已登录账户",
    missingPage: "页面暂不可用",
    backHome: "返回首页",
  },
} as const;

export type Locale = keyof typeof dictionary;
export type Copy = (typeof dictionary)[Locale];

const preferenceKey = "carepath-language";

export function preferredLocale(): Locale {
  try {
    return localStorage.getItem(preferenceKey) === "zh-CN" ? "zh-CN" : "en";
  } catch {
    return "en";
  }
}

export function storeLocale(locale: Locale): void {
  try {
    localStorage.setItem(preferenceKey, locale);
  } catch {
    // The current page still supports switching languages without storage.
  }
}

export function copyFor(locale: Locale): Copy {
  return dictionary[locale];
}
