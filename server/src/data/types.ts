export interface Card {
    id: number;
    cardType: string;
    text: string;
    numAnswers: number;
    expansion: string;
    createdAt?: string;
    owner?: {
        name?: string; // left out while the round is undecided, so nobody learns who played what
        pID: number;
    }
}

