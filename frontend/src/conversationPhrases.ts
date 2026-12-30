import type { Locale } from "./copy";
import type { Pair } from "./visitCardData";

// Patient and staff can use the same small phrasebook without a connection.
// Each entry is a whole utterance. Never translate just part of a longer message.
export const askForHelp: Pair = ["Could someone help me see a doctor?", "请问有人能帮我联系医生吗？"];
export const patientPhrases: Pair[] = [
  ["I don’t understand.", "我没听懂。"],
  ["I can’t speak Chinese.", "我不会说中文。"],
  ["Please type your reply here.", "请在这里输入您的回复。"],
  ["I cannot speak Mandarin.", "我不会说普通话。"],
  ["I don’t speak Chinese.", "我不会中文。"],
  ["I don’t speak Mandarin.", "我不会普通话。"],
  ["I can’t speak English.", "我不会说英语。"],
  ["Could you say that again?", "请再说一遍好吗？"],
  ["I need an interpreter.", "我需要一位口译员。"],
  ["I speak English.", "我会说英语。"],
  ["I’m not sure.", "我不确定。"],
  ["Hello.", "您好。"],
  ["Hi.", "你好。"],
  ["Can you speak English?", "您会说英语吗？"],
  ["Thank you.", "谢谢。"],
  ["I have a toothache.", "我牙痛。"],
  ["My tooth hurts.", "我牙疼。"],
  ["My tooth has been hurting for two days.", "我的牙已经疼了两天。"],
  ["The tooth at the back on the left hurts when I eat.", "我吃东西时左边的后牙会疼。"],
  ["I have a sore throat.", "我喉咙痛。"],
  ["I have a cough.", "我咳嗽。"],
  ["I have a rash on my arm.", "我手臂上有皮疹。"],
  ["I don’t have an appointment.", "我没有预约。"],
  ["I don’t have a Chinese ID card.", "我没有中国居民身份证。"],
  ["I don’t have a local phone number.", "我没有本地手机号。"],
  ["When can I get my results?", "我什么时候可以拿到报告？"],
  ["Can I get a receipt?", "可以给我收据吗？"],
  ["Hello, doctor.", "医生您好。"],
  ["I can’t speak Chinese. Could you type it for me?", "我不会说中文，可以请您打字吗？"],
  ["Could you help me?", "您能帮我一下吗？"],
  ["I’d like to register.", "我想挂号。"],
  ["I have an appointment.", "我有预约。"],
  ["This is my first visit.", "这是我第一次来就诊。"],
  ["It started yesterday.", "昨天开始的。"],
  ["Since last night.", "从昨晚开始。"],
  ["For two days.", "两天了。"],
  ["It hurts here.", "这里疼。"],
  ["On the left.", "左边。"],
  ["On the right.", "右边。"],
  askForHelp,
  ["I don’t feel well.", "我身体不舒服。"],
  ["I need to see a doctor.", "我想看医生。"],
  ["It hurts when I eat.", "吃东西的时候会疼。"],
  ["I don’t feel well. Where should I go? Can someone help me see a doctor?", "我身体不舒服，该去哪里？有没有人能帮我看医生？"],
];

export const staffPhrases: Pair[] = [
  ["Where does it hurt?", "哪里疼？"],
  ["When did it start?", "什么时候开始的？"],
  ["Please point to the area.", "请指一下具体的位置。"],
  ["How long has it been?", "持续多久了？"],
  ["How are you feeling?", "您感觉怎么样？"],
  ["What’s bothering you?", "请问哪里不舒服？"],
  ["Do you have any allergies?", "您有过敏史吗？"],
  ["Are you taking any medications?", "您现在有在用药吗？"],
  ["Can you show me your visit card?", "可以给我看一下您的就诊卡吗？"],
  ["Please show your appointment confirmation.", "请出示预约记录。"],
  ["Please check your name.", "请核对您的姓名。"],
  ["Please watch the screen for your number.", "请留意屏幕上的叫号信息。"],
  ["Please bring the paper copy.", "请带上纸质版。"],
  ["You can check the results on WeChat.", "可以在微信上查看报告。"],
  ["After 3 PM tomorrow.", "明天下午三点以后。"],
  ["You can check it on the official WeChat account after 3 PM tomorrow.", "明天下午三点以后，可以在微信公众号里面查看。"],
  ["You can check the results on the official WeChat account after 3 PM tomorrow.", "明天下午三点以后，可以在微信公众号里面查看报告。"],
  ["Please check with your insurer.", "请向您的保险公司确认。"],
  ["I can write it down.", "我可以写下来。"],
  ["Hello, how can I help?", "您好，请问需要什么帮助？"],
  ["Where do you feel unwell?", "哪里不舒服？"],
  ["What brings you in today?", "今天哪里不舒服？"],
  ["How many days has it been?", "几天了？"],
  ["Which side hurts?", "哪边疼？"],
  ["Is it on the left or the right?", "左边还是右边？"],
  ["Do you have an appointment?", "您有预约吗？"],
  ["Is this your first visit?", "您是第一次来就诊吗？"],
  ["Please type it here.", "请在这里打字。"],
  ["Could you show me your appointment?", "可以给我看看您的预约吗？"],
];

function key(text: string) {
  return text.normalize("NFKC").trim().toLowerCase().replace(/[‘’]/g, "'")
    .replace(/\bcannot\b/g, "can't").replace(/\s+/g, " ").replace(/[.。?!]$/, "");
}

export function makePhrasebook(pairs: readonly Pair[]) {
  const words = { en: new Map<string, string>(), "zh-CN": new Map<string, string>() };
  for (const [en, zh] of pairs) {
    words.en.set(key(en), zh);
    words["zh-CN"].set(key(zh), en);
  }
  return (text: string, source: Locale) => words[source].get(key(text));
}

// Highlight numbers for side-by-side checking, without rewriting either text.
const numbers = /(\d+(?:[:./-]\d+)*(?:\s*(?:a\.?m\.?|p\.?m\.?))?|[零一二三四五六七八九十百两]+(?=[年月日点时分秒天周])|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b)/gi;
export function splitNumbers(text: string) {
  return text.split(numbers);
}
