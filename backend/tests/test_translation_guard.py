"""Exercise the sentence guard without a database, API or model."""
import pytest

from app.care.communication import valid_translation


@pytest.mark.parametrize(("zh", "en"), [
    ("请在三天后领取报告。", "Please pick up the report in three days."),
    ("请帮我核对预约时间。", "Please help me verify the appointment time."),
    ("请在3天后领取报告。", "Please collect the report in three days."),
    ("请在三天后领取报告。", "Please retrieve your report after 3 days."),
    ("请在两小时后拿报告。", "Please get your report in two hours."),
    ("请在十分钟后取报告。", "Please pick up the report in 10 minutes."),
    ("我什么时候可以拿到报告？", "When can I get my results?"),
    ("请帮我确认我的预约时间。", "Please help me check my appointment time."),
])
def test_matching_visit_requests(zh, en):
    assert valid_translation(zh, en, "zh-CN")
    assert valid_translation(en, zh, "en")


@pytest.mark.parametrize("en", [
    "Please pick up the report in two days.",
    "Please pick up the report in 13 days.",
    "Please pick up the report in three hours.",
    "Please pick up the report before three days.",
    "Please pick up the report for 3 days.",
    "Please pick up the report now.",
    "Please pick up the report in three days, now.",
    "Please do not pick up the report in three days.",
    "Please verify the report in three days.",
    "Please pick up the report in three days and take 3 mg.",
    "Please pick up the report in three days at the hospital.",
    "Please pick up the report in three days, then turn left.",
    "Please pick up the report in three days. You have pneumonia.",
])
def test_report_time_and_safety_cannot_change(en):
    zh = "请在三天后领取报告。"
    assert not valid_translation(zh, en, "zh-CN")
    assert not valid_translation(en, zh, "en")


@pytest.mark.parametrize(("zh", "en"), [
    ("请在十三天后领取报告。", "Please pick up the report in three days."),
    ("请在三天前领取报告。", "Please pick up the report in three days."),
    ("请帮我核对预约时间。", "Please help me verify the appointment date."),
    ("请帮我核对预约时间。", "Please help me verify the appointment."),
    ("请帮我核对预约时间。", "Please help me pick up the appointment time."),
    ("请帮我核对预约时间。", "Please help me verify the appointment time at 9 am."),
    ("请帮我核对上午9点的预约时间。", "Please help me verify the appointment time at 9 pm."),
    ("我左耳朵疼。", "My right ear hurts."),
    ("我不咳嗽。", "I have a cough."),
    ("请在三天后领取报告并服用三毫克药物。", "Please pick up the report in three days."),
])
def test_unmatched_actions_numbers_and_qualifiers_are_rejected(zh, en):
    assert not valid_translation(zh, en, "zh-CN")
    assert not valid_translation(en, zh, "en")


@pytest.mark.parametrize(("en", "zh"), [
    ("My left molar has been aching since last night.", "我的左磨牙从昨晚开始一直疼。"),
    ("My right molar has been hurting since last night.", "我右边的臼齿从昨天晚上起一直疼痛。"),
    ("My left nostril is blocked.", "我左边鼻孔堵住了。"),
    ("My right nostril is clogged.", "我的右侧鼻孔堵塞了。"),
])
def test_spoken_symptom_keeps_its_side_site_and_onset(en, zh):
    assert valid_translation(en, zh, "en")
    assert valid_translation(zh, en, "zh-CN")
    for changed in (zh.translate(str.maketrans("左右", "右左")), zh + "请吃药。"):
        assert not valid_translation(en, changed, "en")
        assert not valid_translation(changed, en, "zh-CN")


@pytest.mark.parametrize(("en", "zh"), [
    ("My left molar has been aching since last night.", "我左边牙疼。"),
    ("My left molar has been aching since last night.", "我的左磨牙从今天开始一直疼。"),
    ("My left nostril is blocked.", "我左边鼻孔堵住了两天。"),
    ("My left nostril is not blocked.", "我左边鼻孔堵住了。"),
    ("Please pick up the report in three days. Please check.", "请在三天后领取报告。"),
    ("Please pick up the report in 3 days, in 2 hours.", "请在3小时后，2天后领取报告。"),
])
def test_no_partial_meaning_or_extra_sentence(en, zh):
    assert not valid_translation(en, zh, "en")
    assert not valid_translation(zh, en, "zh-CN")


@pytest.mark.parametrize(("en", "zh"), [
    ("My right arm hurts.", "我的右腿疼。"),
    ("My left leg hurts.", "我左手疼。"),
    ("My arm hurts since last night.", "我手臂疼。"),
    ("Can I pay by card here?", "我可以在这里用现金支付吗？"),
    ("Can I get a printed receipt here?", "我可以在这里拿收据吗？"),
    ("Can I pay with Alipay?", "我可以用微信付款吗？"),
])
def test_details_must_not_be_changed_or_dropped(en, zh):
    assert not valid_translation(en, zh, "en")
    assert not valid_translation(zh, en, "zh-CN")


@pytest.mark.parametrize(("en", "zh"), [
    ("My right arm hurts.", "我的右手臂疼。"),
    ("Can I pay by card here?", "我可以在这里刷卡支付吗？"),
    ("Can I get a printed receipt here?", "我可以在这里拿到打印的收据吗？"),
    ("Can I pay with Alipay?", "我可以用支付宝付款吗？"),
])
def test_details_can_be_verified_in_both_directions(en, zh):
    assert valid_translation(en, zh, "en")
    assert valid_translation(zh, en, "zh-CN")
