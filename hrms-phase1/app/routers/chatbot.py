"""Chatbot API. Employees only, and only about the signed-in employee.

POST /api/chatbot/message   {"message": "...", "history": [{"role": "user"|"assistant", "content": "..."}]}
GET  /api/chatbot/status    which mode is active

Both need the session cookie; POST also needs the X-CSRF-Token header (like every other write).
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import ROLE_EMPLOYEE, User
from ..schemas import StrictModel
from ..security import get_active_user, limiter
from ..services import chatbot

router = APIRouter(prefix="/api/chatbot", tags=["chatbot"])


class ChatTurn(StrictModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=4000)


class ChatIn(StrictModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[ChatTurn] = Field(default_factory=list, max_length=20)


def _employee(user: User) -> None:
    if user.role != ROLE_EMPLOYEE:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "The assistant is for employees.")


@router.get("/status")
def chat_status(user: User = Depends(get_active_user)) -> dict:
    _employee(user)
    return {"mode": "ai" if chatbot.ai_enabled() else "builtin", "suggestions": chatbot.DEFAULT_SUGGESTIONS,
            "greeting": f"Hi {user.full_name.split()[0]}! Ask me about your attendance, salary, tasks or profile."}


@router.post("/message")
def chat_message(body: ChatIn, user: User = Depends(get_active_user), db: Session = Depends(get_db)) -> dict:
    _employee(user)
    limiter.check(f"chat:{user.id}", 20, 60)
    if chatbot.ai_enabled():
        try:  # daily cap per employee keeps API costs bounded; past it, the built-in assistant answers
            limiter.check(f"chat-ai:{user.id}", 200, 86400)
            answer = chatbot.ai_reply(db, user, body.message, [t.model_dump() for t in body.history])
        except HTTPException:
            answer = None
        if answer:
            return answer
    return chatbot.builtin_reply(db, user, body.message)
