import { CheckCircle, AlertCircle } from 'lucide-react';

interface MessageBubbleProps {
  message: {
    type: 'user' | 'bot';
    text: string;
    timestamp: Date;
    isFromFAQ?: boolean;
    confidence?: number;
    isEscalated?: boolean;
    source?: string;
  };
}

export default function MessageBubble({ message }: MessageBubbleProps) {
  const isUser = message.type === 'user';

  return (
    <div className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-xs px-4 py-2 rounded-lg ${
          isUser
            ? 'bg-blue-600 text-white rounded-br-none'
            : 'bg-card text-card-foreground border border-border rounded-bl-none'
        }`}
      >
        <p className='text-sm break-words'>{message.text}</p>

        <div className='flex items-center gap-1 mt-1 text-xs'>
          {!isUser && message.isFromFAQ && (
            <div className='flex items-center gap-1'>
              <CheckCircle className='w-3 h-3 text-green-600 dark:text-green-400' />
              <span className='text-muted-foreground'>From FAQ</span>
            </div>
          )}

          {!isUser && message.isEscalated && (
            <div className='flex items-center gap-1'>
              <AlertCircle className='w-3 h-3 text-blue-600 dark:text-blue-400' />
              <span className='text-muted-foreground'>Escalated to support</span>
            </div>
          )}

          {!isUser && message.source && (
            <span className='text-muted-foreground text-xs italic'>{message.source}</span>
          )}

          {isUser && (
            <span className='text-blue-100 text-xs'>
              {message.timestamp.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
