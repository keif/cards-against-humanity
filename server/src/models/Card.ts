import cards from "@/data/cards";
import shuffle from "lodash/shuffle";
import { Card } from "@/data/types";
import { CardService } from "@/services/cardService";
import logger from "@/utils/logger";

// Singleton CardService instance (set during server initialization)
let cardService: CardService | null = null;

/**
 * Initialize the card service with a Redis client
 */
export function initializeCardService(service: CardService): void {
    cardService = service;
    logger.info('Card model initialized with CardService');
}

/**
 * Fallback to static cards if Redis is unavailable
 */
function getShuffledACardStatic(pack: string = 'Base'): Card[] {
    return shuffle(cards.filter(card => card.cardType === 'A' && card.expansion === pack));
}

/**
 * Fallback to static cards if Redis is unavailable
 * @param numAnswers - Filter by number of answers:
 *   - undefined: every prompt
 *   - 0: multi-answer prompts only (numAnswers > 1)
 *   - positive number: exact match
 */
function getShuffledQCardStatic(pack: string = 'Base', numAnswers?: number): Card[] {
    return shuffle(cards.filter(card => card.cardType === 'Q' && card.expansion === pack && matchesNumAnswers(card, numAnswers)));
}

export function matchesNumAnswers(card: Card, numAnswers?: number): boolean {
    if (numAnswers === undefined) return true;
    return numAnswers === 0 ? card.numAnswers > 1 : card.numAnswers === numAnswers;
}

/**
 * Get shuffled answer cards (uses Redis if available, falls back to static)
 */
export async function getShuffledACard(expansion: string = 'Base'): Promise<Card[]> {
    if (cardService) {
        try {
            return await cardService.getShuffledAnswerCards(expansion);
        } catch (error) {
            logger.error('Failed to get cards from Redis, falling back to static', {
                error: error instanceof Error ? error.message : String(error)
            });
            return getShuffledACardStatic(expansion);
        }
    }

    logger.warn('CardService not initialized, using static cards');
    return getShuffledACardStatic(expansion);
}

/**
 * Get shuffled question cards (uses Redis if available, falls back to static)
 * @param expansion - Card expansion pack (default: 'Base')
 * @param numAnswers - Filter by number of answers:
 *   - undefined: every prompt
 *   - 0: multi-answer prompts only (numAnswers > 1)
 *   - positive number: exact match
 */
export async function getShuffledQCard(expansion: string = 'Base', numAnswers?: number): Promise<Card[]> {
    if (cardService) {
        try {
            return await cardService.getShuffledQuestionCards(expansion, numAnswers);
        } catch (error) {
            logger.error('Failed to get cards from Redis, falling back to static', {
                error: error instanceof Error ? error.message : String(error)
            });
            return getShuffledQCardStatic(expansion, numAnswers);
        }
    }

    logger.warn('CardService not initialized, using static cards');
    return getShuffledQCardStatic(expansion, numAnswers);
}

/**
 * Get the CardService instance (for advanced operations)
 */
export function getCardService(): CardService | null {
    return cardService;
}
