class ChatBot {
    constructor() {
        this.API_BASE_URL = 'http://localhost:8000';
        this.conversations = [];
        this.currentConversation = null;
        this.isLoading = false;
        this.selectedModel = "llama-3.1-8b-instant"; // Updated default model
        
        this.init();
    }

    init() {
        this.bindEvents();
        this.loadInitialData();
    }

    bindEvents() {
        document.getElementById('menuBtn').addEventListener('click', () => this.toggleSidebar());
        document.getElementById('newChatBtn').addEventListener('click', () => this.createNewConversation());
        document.getElementById('startChatBtn').addEventListener('click', () => this.createNewConversation());
        
        document.getElementById('messageForm').addEventListener('submit', (e) => this.handleSendMessage(e));
        document.getElementById('messageInput').addEventListener('keydown', (e) => this.handleKeyPress(e));
        
        document.getElementById('modelSelect').addEventListener('change', (e) => {
            this.selectedModel = e.target.value;
        });
        
        document.getElementById('closeErrorModal').addEventListener('click', () => this.hideErrorModal());
        document.getElementById('confirmError').addEventListener('click', () => this.hideErrorModal());
        
        document.getElementById('errorModal').addEventListener('click', (e) => {
            if (e.target === document.getElementById('errorModal')) {
                this.hideErrorModal();
            }
        });
        
        // Set the default model in dropdown
        document.getElementById('modelSelect').value = this.selectedModel;
    }

    async loadInitialData() {
        try {
            this.showLoading();
            
            const [conversations, models] = await Promise.all([
                this.fetchConversations(),
                this.fetchModels()
            ]);
            
            this.conversations = conversations;
            this.renderConversations();
            
            if (this.conversations.length > 0) {
                await this.selectConversation(this.conversations[0]);
            } else {
                await this.createNewConversation();
            }
            
        } catch (error) {
            this.showError('Failed to load initial data. Please make sure the backend server is running on http://localhost:8000');
            console.error('Error loading initial data:', error);
        } finally {
            this.hideLoading();
        }
    }

    async fetchConversations() {
        const response = await fetch(`${this.API_BASE_URL}/conversations/`);
        if (!response.ok) throw new Error('Failed to fetch conversations');
        return await response.json();
    }

    async fetchModels() {
        const response = await fetch(`${this.API_BASE_URL}/models`);
        if (!response.ok) throw new Error('Failed to fetch models');
        return await response.json();
    }

    async fetchConversation(conversationId) {
        const response = await fetch(`${this.API_BASE_URL}/conversations/${conversationId}`);
        if (!response.ok) throw new Error('Failed to fetch conversation');
        return await response.json();
    }

    async createNewConversation(title = 'New Chat') {
        try {
            this.showLoading();
            
            const response = await fetch(`${this.API_BASE_URL}/conversations/`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ title })
            });
            
            if (!response.ok) throw new Error('Failed to create conversation');
            
            const newConversation = await response.json();
            this.conversations.unshift(newConversation);
            this.renderConversations();
            await this.selectConversation(newConversation);
            
        } catch (error) {
            this.showError('Failed to create new conversation');
            console.error('Error creating conversation:', error);
        } finally {
            this.hideLoading();
        }
    }

    async deleteConversation(conversationId) {
        if (!confirm('Are you sure you want to delete this conversation?')) {
            return;
        }

        try {
            this.showLoading();
            
            const response = await fetch(`${this.API_BASE_URL}/conversations/${conversationId}`, {
                method: 'DELETE'
            });
            
            if (!response.ok) throw new Error('Failed to delete conversation');
            
            this.conversations = this.conversations.filter(conv => conv.id !== conversationId);
            this.renderConversations();
            
            if (this.currentConversation && this.currentConversation.id === conversationId) {
                if (this.conversations.length > 0) {
                    await this.selectConversation(this.conversations[0]);
                } else {
                    await this.createNewConversation();
                }
            }
            
        } catch (error) {
            this.showError('Failed to delete conversation');
            console.error('Error deleting conversation:', error);
        } finally {
            this.hideLoading();
        }
    }

    async selectConversation(conversation) {
        try {
            this.showLoading();
            
            const fullConversation = await this.fetchConversation(conversation.id);
            this.currentConversation = fullConversation;
            
            this.renderConversations();
            this.showChatInterface();
            this.renderMessages();
            
            if (window.innerWidth <= 768) {
                this.toggleSidebar(false);
            }
            
        } catch (error) {
            this.showError('Failed to load conversation');
            console.error('Error selecting conversation:', error);
        } finally {
            this.hideLoading();
        }
    }

    async handleSendMessage(e) {
        e.preventDefault();
        
        const messageInput = document.getElementById('messageInput');
        const message = messageInput.value.trim();
        
        if (!message || this.isLoading) return;
        
        try {
            this.isLoading = true;
            this.disableInput();
            
            this.addMessageToUI({
                content: message,
                role: 'user',
                timestamp: new Date().toISOString(),
                id: Date.now()
            });
            
            messageInput.value = '';
            this.adjustTextareaHeight(messageInput);
            
            this.showTypingIndicator();
            
            const response = await fetch(`${this.API_BASE_URL}/chat/`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    message: message,
                    conversation_id: this.currentConversation?.id || null,
                    model: this.selectedModel
                })
            });
            
            if (!response.ok) throw new Error('Failed to send message');
            
            const data = await response.json();
            
            this.hideTypingIndicator();
            this.addMessageToUI({
                content: data.response,
                role: 'assistant',
                timestamp: new Date().toISOString(),
                id: data.message_id
            });
            
            this.conversations = await this.fetchConversations();
            this.renderConversations();
            
        } catch (error) {
            this.hideTypingIndicator();
            this.showError('Failed to send message. Please try again.');
            console.error('Error sending message:', error);
        } finally {
            this.isLoading = false;
            this.enableInput();
        }
    }

    handleKeyPress(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            document.getElementById('messageForm').dispatchEvent(new Event('submit'));
        }
    }

    addMessageToUI(message) {
        const messagesContainer = document.getElementById('messagesContainer');
        const messageElement = this.createMessageElement(message);
        messagesContainer.appendChild(messageElement);
        this.scrollToBottom();
    }

    createMessageElement(message) {
        const isUser = message.role === 'user';
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${isUser ? 'user-message' : 'assistant-message'}`;
        
        const time = new Date(message.timestamp).toLocaleTimeString();
        
        messageDiv.innerHTML = `
            <div class="message-avatar">
                <div class="avatar ${isUser ? 'user-avatar' : 'bot-avatar'}">
                    <i class="fas ${isUser ? 'fa-user' : 'fa-robot'}"></i>
                </div>
            </div>
            <div class="message-content">
                <div class="message-text">${this.escapeHtml(message.content)}</div>
                <div class="message-time">${time}</div>
            </div>
        `;
        
        return messageDiv;
    }

    showTypingIndicator() {
        const messagesContainer = document.getElementById('messagesContainer');
        const typingDiv = document.createElement('div');
        typingDiv.className = 'message assistant-message';
        typingDiv.id = 'typingIndicator';
        
        typingDiv.innerHTML = `
            <div class="message-avatar">
                <div class="avatar bot-avatar">
                    <i class="fas fa-robot"></i>
                </div>
            </div>
            <div class="message-content">
                <div class="message-text typing-indicator">
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
            </div>
        `;
        
        messagesContainer.appendChild(typingDiv);
        this.scrollToBottom();
    }

    hideTypingIndicator() {
        const typingIndicator = document.getElementById('typingIndicator');
        if (typingIndicator) {
            typingIndicator.remove();
        }
    }

    renderConversations() {
        const conversationsList = document.getElementById('conversationsList');
        
        if (this.conversations.length === 0) {
            conversationsList.innerHTML = `
                <div class="no-conversations">
                    <i class="fas fa-comments"></i>
                    <p>No conversations yet</p>
                    <button class="start-chat-btn" onclick="chatBot.createNewConversation()">
                        <i class="fas fa-plus"></i>
                        Start a Chat
                    </button>
                </div>
            `;
            return;
        }
        
        conversationsList.innerHTML = this.conversations.map(conversation => `
            <div class="conversation-item ${this.currentConversation?.id === conversation.id ? 'active' : ''}" 
                 onclick="chatBot.selectConversation(${JSON.stringify(conversation).replace(/"/g, '&quot;')})">
                <div class="conversation-icon">
                    <i class="fas fa-comment"></i>
                </div>
                <div class="conversation-info">
                    <div class="conversation-title">${this.escapeHtml(conversation.title || `Chat ${conversation.id}`)}</div>
                    <div class="conversation-meta">${conversation.messages?.length || 0} messages</div>
                </div>
                <button class="delete-conversation-btn" onclick="event.stopPropagation(); chatBot.deleteConversation(${conversation.id})">
                    <i class="fas fa-trash"></i>
                </button>
            </div>
        `).join('');
    }

    renderMessages() {
        const messagesContainer = document.getElementById('messagesContainer');
        const chatTitle = document.getElementById('chatTitle');
        const messageCount = document.getElementById('messageCount');
        
        if (!this.currentConversation) return;
        
        chatTitle.textContent = this.currentConversation.title || `Chat ${this.currentConversation.id}`;
        messageCount.textContent = `${this.currentConversation.messages?.length || 0} messages`;
        
        messagesContainer.innerHTML = '';
        if (this.currentConversation.messages) {
            this.currentConversation.messages.forEach(message => {
                const messageElement = this.createMessageElement(message);
                messagesContainer.appendChild(messageElement);
            });
        }
        
        this.scrollToBottom();
    }

    showChatInterface() {
        document.getElementById('welcomeMessage').classList.add('hidden');
        document.getElementById('chatInterface').classList.remove('hidden');
    }

    showWelcomeMessage() {
        document.getElementById('welcomeMessage').classList.remove('hidden');
        document.getElementById('chatInterface').classList.add('hidden');
    }

    toggleSidebar(show) {
        const sidebar = document.getElementById('sidebar');
        if (show !== undefined) {
            sidebar.classList.toggle('open', show);
        } else {
            sidebar.classList.toggle('open');
        }
    }

    scrollToBottom() {
        const messagesContainer = document.getElementById('messagesContainer');
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    adjustTextareaHeight(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
    }

    disableInput() {
        document.getElementById('messageInput').disabled = true;
        document.getElementById('sendBtn').disabled = true;
    }

    enableInput() {
        document.getElementById('messageInput').disabled = false;
        document.getElementById('sendBtn').disabled = false;
        document.getElementById('messageInput').focus();
    }

    showLoading() {
        document.getElementById('loadingOverlay').classList.remove('hidden');
    }

    hideLoading() {
        document.getElementById('loadingOverlay').classList.add('hidden');
    }

    showError(message) {
        document.getElementById('errorMessage').textContent = message;
        document.getElementById('errorModal').classList.remove('hidden');
    }

    hideErrorModal() {
        document.getElementById('errorModal').classList.add('hidden');
    }

    escapeHtml(unsafe) {
        return unsafe
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }
}

// Auto-adjust textarea height
document.addEventListener('DOMContentLoaded', function() {
    const textarea = document.getElementById('messageInput');
    if (textarea) {
        textarea.addEventListener('input', function() {
            this.style.height = 'auto';
            this.style.height = Math.min(this.scrollHeight, 120) + 'px';
        });
    }
});

// Initialize the chatbot when the page loads
let chatBot;
document.addEventListener('DOMContentLoaded', function() {
    chatBot = new ChatBot();
});