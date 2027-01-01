import { inject, injectable } from 'inversify';
import { ObjectId } from 'mongodb';
import {
  ChatMessageResponse,
  EscalateQuestionRequest,
  ISupportQuestion,
  SupportQuestionStatus,
  SUPPORT_CHAT_TYPES,
  ChatMessageRequest,
} from '../types.js';
import { FAQRetrievalService } from './FAQRetrievalService.js';
import { FAQRepository } from '../repositories/providers/mongodb/index.js';
import { SupportQuestionRepository } from '../repositories/providers/mongodb/index.js';
@injectable()
export class ChatService {

  constructor(
    @inject(SUPPORT_CHAT_TYPES.FAQRetrievalService) private faqRetrieval: FAQRetrievalService,
    @inject(SUPPORT_CHAT_TYPES.FAQRepo) private faqRepo: FAQRepository,
    @inject(SUPPORT_CHAT_TYPES.SupportQuestionRepo) private questionRepo: SupportQuestionRepository
  ) {}

  async handleUserQuestion(
    userId: ObjectId,
    messageRequest: ChatMessageRequest,
    courseId?: ObjectId,
    courseVersionId?: ObjectId,
    cohortId?: ObjectId
  ): Promise<ChatMessageResponse> {
    try {
      // Create question record
      const question = await this.questionRepo.create({
        userId,
        courseId,
        courseVersionId,
        cohortId,
        question: messageRequest.question,
        context: messageRequest.context,
        status: SupportQuestionStatus.PENDING,
        learnersSeenResponse: false,
      });

      // Try to retrieve matching FAQ
      const retrievalResult = await this.faqRetrieval.retrieveFAQ(messageRequest.question);

      if (retrievalResult) {
        // Update question with FAQ match
        await this.questionRepo.setFaqMatch(
          question._id!,
          retrievalResult.faq._id!,
          retrievalResult.score
        );

        // Increment FAQ usage count
        await this.faqRepo.incrementUsageCount(retrievalResult.faq._id!);

        return {
          response: retrievalResult.faq.answer,
          confidence: retrievalResult.score,
          faqId: retrievalResult.faq._id,
          isFromFAQ: true,
          isEscalated: false,
          questionId: question._id!,
          source: this.formatFaqSource(retrievalResult.faq),
        };
      }

      // No FAQ match - escalate to admin. The status has to be persisted, not
      // just reported in the response, or the question is indistinguishable
      // from an answered one in the admin queue.
      await this.questionRepo.updateStatus(question._id!, SupportQuestionStatus.ESCALATED);

      return {
        response: "I'm not sure about that. Let me connect you with our support team. They'll review your question and get back to you soon.",
        confidence: 0,
        isFromFAQ: false,
        isEscalated: true,
        questionId: question._id!,
      };
    } catch (error) {
      console.error('Error handling user question', error);
      throw error;
    }
  }

  /**
   * Loads the learner's question history and enriches FAQ-matched entries with
   * their FAQ answer so reopening the chat restores complete bot responses.
   */
  async getQuestionHistory(
    userId: ObjectId,
    limit: number = 50,
  ): Promise<ISupportQuestion[]> {
    try {
      const questions = await this.questionRepo.findByUserId(userId, limit);
      const faqIds = Array.from(
        new Map(
          questions
            .filter(q => q.matchedFaqId && ObjectId.isValid(q.matchedFaqId))
            .map(q => {
              const id =
                q.matchedFaqId instanceof ObjectId
                  ? q.matchedFaqId
                  : new ObjectId(q.matchedFaqId);
              return [id.toString(), id];
            }),
        ).values(),
      );

      if (
        faqIds.length === 0 ||
        typeof this.faqRepo?.findByIds !== 'function'
      ) {
        return questions;
      }

      const faqs = await this.faqRepo.findByIds(faqIds);
      const faqById = new Map(
        faqs.filter(faq => faq._id).map(faq => [faq._id!.toString(), faq]),
      );

      return questions.map(q => {
        const faq = q.matchedFaqId
          ? faqById.get(q.matchedFaqId.toString())
          : undefined;
        if (!faq) return q;

        return {
          ...q,
          faqAnswer: faq.answer,
          faqSource: this.formatFaqSource(faq),
        };
      });
    } catch (error) {
      console.error('Error fetching question history', error);
      throw error;
    }
  }

  private formatFaqSource(faq: {
    createdAt?: Date | string;
  }): string | undefined {
    if (!faq.createdAt) return undefined;
    return `From our FAQ (Added on ${new Date(faq.createdAt).toLocaleDateString()})`;
  }

  async getQuestion(questionId: ObjectId): Promise<ISupportQuestion | null> {
    try {
      return await this.questionRepo.findById(questionId);
    } catch (error) {
      console.error('Error fetching question', error);
      throw error;
    }
  }

  /**
   * Attaches the learner's technical-issue report to a question the bot could
   * not answer. Deliberately idempotent — a learner who edits and resubmits
   * replaces the report rather than opening a second ticket.
   */
  async escalateQuestion(
    questionId: ObjectId,
    request: EscalateQuestionRequest
  ): Promise<ISupportQuestion | null> {
    try {
      return await this.questionRepo.setEscalation(questionId, {
        category: request.category,
        details: request.details,
        contactEmail: request.contactEmail,
        submittedAt: new Date(),
      });
    } catch (error) {
      console.error('Error escalating question', error);
      throw error;
    }
  }

  async rateResolution(
    questionId: ObjectId,
    rating: 'helpful' | 'not_helpful'
  ): Promise<ISupportQuestion | null> {
    try {
      const updated = await this.questionRepo.setResolutionRating(questionId, rating);
      console.log(`Question ${questionId} rated as ${rating}`);
      return updated;
    } catch (error) {
      console.error('Error rating resolution', error);
      throw error;
    }
  }
}
