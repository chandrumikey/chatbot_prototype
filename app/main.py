from fastapi import FastAPI, Depends, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import create_engine, Column, Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import sessionmaker, Session, relationship
from sqlalchemy.sql import func
from pydantic import BaseModel
from datetime import datetime
from typing import List, Optional
import os
from dotenv import load_dotenv

# Load environment variables
load_dotenv()

# Database configuration
def get_database_url():
    database_url = os.getenv("DATABASE_URL", "sqlite:///./chatbot.db")
    
    if database_url.startswith('postgresql://'):
        database_url = database_url.replace('postgresql://', 'postgresql+psycopg2://')
    
    return database_url

DATABASE_URL = get_database_url()
print(f"🔗 Database URL: {DATABASE_URL}")

try:
    if DATABASE_URL.startswith('sqlite'):
        engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})
    else:
        engine = create_engine(DATABASE_URL, pool_pre_ping=True)
    
    with engine.connect() as conn:
        db_type = "PostgreSQL" if "postgresql" in DATABASE_URL else "SQLite"
        print(f"✅ {db_type} database connection successful!")
        
except Exception as e:
    print(f"❌ Database connection failed: {e}")
    print("🔄 Falling back to SQLite...")
    DATABASE_URL = "sqlite:///./chatbot.db"
    engine = create_engine(DATABASE_URL, connect_args={"check_same_thread": False})

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

# Database Models
class Conversation(Base):
    __tablename__ = "conversations"
    
    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(255), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), onupdate=func.now())
    
    messages = relationship("Message", back_populates="conversation", cascade="all, delete-orphan")

class Message(Base):
    __tablename__ = "messages"
    
    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(Integer, ForeignKey("conversations.id", ondelete="CASCADE"))
    content = Column(Text, nullable=False)
    role = Column(String(50), nullable=False)
    timestamp = Column(DateTime(timezone=True), server_default=func.now())
    
    conversation = relationship("Conversation", back_populates="messages")

# Pydantic Schemas
class MessageBase(BaseModel):
    content: str
    role: str

class MessageResponse(MessageBase):
    id: int
    conversation_id: int
    timestamp: datetime
    
    class Config:
        from_attributes = True

class ConversationBase(BaseModel):
    title: Optional[str] = None

class ConversationCreate(ConversationBase):
    pass

class ConversationResponse(ConversationBase):
    id: int
    created_at: datetime
    updated_at: Optional[datetime]
    messages: List[MessageResponse] = []
    
    class Config:
        from_attributes = True

class ChatRequest(BaseModel):
    message: str
    conversation_id: Optional[int] = None
    model: str = "llama-3.1-8b-instant"  # Updated default model

class ChatResponse(BaseModel):
    response: str
    conversation_id: int
    message_id: int

# Groq Client
class GroqClient:
    def __init__(self):
        try:
            import groq
            api_key = os.getenv("GROQ_API_KEY")
            if not api_key:
                print("⚠️  GROQ_API_KEY not found. Using mock responses.")
                self.available = False
                return
                
            self.client = groq.Groq(api_key=api_key)
            self.available = True
            print("✅ Groq client initialized successfully!")
        except ImportError:
            print("⚠️  groq module not installed. Using mock responses.")
            self.available = False
        except Exception as e:
            print(f"⚠️  Groq initialization failed: {e}")
            self.available = False
    
    def generate_response(self, messages: list, model: str = "llama-3.1-8b-instant") -> str:
        if not self.available:
            return "🤖 Hello! I'm your AI assistant. This is a mock response. To get real AI responses, please ensure you have installed the groq package (pip install groq) and set a valid GROQ_API_KEY in your .env file."
        
        try:
            chat_completion = self.client.chat.completions.create(
                messages=messages,
                model=model,
                temperature=0.7,
                max_tokens=1024,
                top_p=1,
                stream=False,
            )
            return chat_completion.choices[0].message.content
            
        except Exception as e:
            error_msg = f"AI service error: {str(e)}"
            print(f"❌ {error_msg}")
            return error_msg

# Updated available models
AVAILABLE_MODELS = [
    "llama-3.1-8b-instant",      # Fast, efficient model
    "llama-3.1-70b-versatile",   # More powerful model
    "mixtral-8x7b-32768",        # Mixture of experts model
    "gemma2-9b-it"               # Latest Gemma model
]

# FastAPI app
app = FastAPI(
    title="AI ChatBot API",
    description="A powerful chatbot using FastAPI, PostgreSQL/SQLite, and Groq AI",
    version="1.0.0",
    docs_url="/docs",
    redoc_url="/redoc"
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

# Initialize Groq client
groq_client = GroqClient()

@app.on_event("startup")
def startup_event():
    try:
        Base.metadata.create_all(bind=engine)
        print("✅ Database tables created successfully!")
        print("🚀 Application is ready! Visit http://localhost:8000/docs")
    except Exception as e:
        print(f"❌ Error creating database tables: {e}")

# Routes
@app.get("/")
def read_root():
    db_type = "PostgreSQL" if "postgresql" in DATABASE_URL else "SQLite"
    return {
        "message": "🤖 AI ChatBot API is running!",
        "status": "healthy",
        "database": db_type,
        "groq_available": groq_client.available,
        "documentation": "/docs",
        "version": "1.0.0"
    }

@app.get("/health")
def health_check():
    return {
        "status": "healthy", 
        "timestamp": datetime.now(),
        "database": "connected",
        "groq_api": "available" if groq_client.available else "unavailable"
    }

@app.get("/models")
def get_available_models():
    return {
        "models": AVAILABLE_MODELS, 
        "groq_available": groq_client.available,
        "current_default": "llama-3.1-8b-instant"
    }

@app.post("/conversations/", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
def create_conversation(conversation: ConversationCreate, db: Session = Depends(get_db)):
    db_conversation = Conversation(**conversation.dict())
    db.add(db_conversation)
    db.commit()
    db.refresh(db_conversation)
    return db_conversation

@app.get("/conversations/", response_model=List[ConversationResponse])
def get_conversations(skip: int = 0, limit: int = 100, db: Session = Depends(get_db)):
    conversations = db.query(Conversation).offset(skip).limit(limit).all()
    return conversations

@app.get("/conversations/{conversation_id}", response_model=ConversationResponse)
def get_conversation(conversation_id: int, db: Session = Depends(get_db)):
    conversation = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conversation

@app.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: int, db: Session = Depends(get_db)):
    conversation = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    
    db.delete(conversation)
    db.commit()
    return {"message": "Conversation deleted successfully"}

@app.get("/conversations/{conversation_id}/messages", response_model=List[MessageResponse])
def get_conversation_messages(conversation_id: int, db: Session = Depends(get_db)):
    conversation = db.query(Conversation).filter(Conversation.id == conversation_id).first()
    if not conversation:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return conversation.messages

@app.post("/chat/", response_model=ChatResponse)
async def chat(chat_request: ChatRequest, db: Session = Depends(get_db)):
    if chat_request.model not in AVAILABLE_MODELS:
        raise HTTPException(
            status_code=400, 
            detail=f"Invalid model. Available models: {AVAILABLE_MODELS}"
        )
    
    if chat_request.conversation_id:
        conversation = db.query(Conversation).filter(
            Conversation.id == chat_request.conversation_id
        ).first()
        if not conversation:
            raise HTTPException(status_code=404, detail="Conversation not found")
    else:
        title = chat_request.message[:50] + "..." if len(chat_request.message) > 50 else chat_request.message
        conversation = Conversation(title=title)
        db.add(conversation)
        db.commit()
        db.refresh(conversation)
    
    user_message = Message(
        conversation_id=conversation.id,
        content=chat_request.message,
        role="user"
    )
    db.add(user_message)
    db.commit()
    db.refresh(user_message)
    
    previous_messages = db.query(Message).filter(
        Message.conversation_id == conversation.id
    ).order_by(Message.timestamp.asc()).all()
    
    messages_for_groq = [
        {"role": msg.role, "content": msg.content}
        for msg in previous_messages
    ]
    
    assistant_response = groq_client.generate_response(
        messages=messages_for_groq,
        model=chat_request.model
    )
    
    assistant_message = Message(
        conversation_id=conversation.id,
        content=assistant_response,
        role="assistant"
    )
    db.add(assistant_message)
    db.commit()
    db.refresh(assistant_message)
    
    return ChatResponse(
        response=assistant_response,
        conversation_id=conversation.id,
        message_id=assistant_message.id
    )

if __name__ == "__main__":
    import uvicorn
    print("🚀 Starting AI ChatBot API Server...")
    print("📚 API Documentation: http://localhost:8000/docs")
    print("🔍 Health Check: http://localhost:8000/health")
    uvicorn.run(app, host="0.0.0.0", port=8000, reload=True)