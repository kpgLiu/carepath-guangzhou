import os
import smtplib
import ssl
import tempfile
from email.message import EmailMessage

from app.config import Settings
from app.errors import AppError

FILE_MAIL_ENVIRONMENTS = {"development", "local_production"}


def ensure_email_config(settings: Settings) -> None:
    if settings.environment in FILE_MAIL_ENVIRONMENTS and settings.dev_mail_dir is not None:
        return
    if settings.smtp_host and settings.smtp_from and settings.smtp_starttls:
        return
    raise AppError(503, "verification_unavailable", "Email verification is unavailable.")


def send_verification_code(settings: Settings, email: str, code: str) -> None:
    ensure_email_config(settings)
    message = EmailMessage()
    message["Subject"] = "CarePath Guangzhou email verification"
    message["To"] = email
    message["From"] = settings.smtp_from or "verification@carepath.invalid"
    message.set_content(
        f"Your verification code is {code}. It expires in 10 minutes. "
        "Ignore this message if you did not request an account."
    )

    if settings.environment in FILE_MAIL_ENVIRONMENTS and settings.dev_mail_dir is not None:
        folder = settings.dev_mail_dir
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=folder, prefix="verify-", suffix=".eml",
                                         delete=False) as output:
            os.chmod(output.name, 0o600)
            output.write(message.as_bytes())
        return

    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        smtp.starttls(context=ssl.create_default_context())
        if settings.smtp_username:
            password = settings.smtp_password.get_secret_value() if settings.smtp_password else ""
            smtp.login(settings.smtp_username, password)
        smtp.send_message(message)
