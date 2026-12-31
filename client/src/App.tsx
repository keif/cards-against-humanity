import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Route, Routes } from "react-router-dom";
import RouteErrorBoundary from "./components/RouteErrorBoundary/RouteErrorBoundary";
import ConnectionBanner from "./components/ConnectionBanner/ConnectionBanner";

// Lazy load screens for code splitting
const HomeScreen = lazy(() => import("./Screens/HomeScreen/HomeScreen"));
const JoinPartyScreen = lazy(() => import("./Screens/JoinPartyScreen/JoinPartyScreen"));
const StartGameScreen = lazy(() => import("./Screens/StartGameScreen/StartGameScreen"));
const PlayerSelectionScreen = lazy(() => import('./Screens/PlayerSelectionScreen/PlayerSelectionScreen'));
const CommunityVotingScreen = lazy(() => import('./Screens/CommunityVotingScreen/CommunityVotingScreen'));
const DeckEditorScreen = lazy(() => import('./Screens/DeckEditorScreen/DeckEditorScreen'));
const DeckScreen = lazy(() => import('./Screens/DeckScreen/DeckScreen'));
const ModeratorDashboard = lazy(() => import('./Screens/ModeratorDashboard/ModeratorDashboard'));

// Documentation screens
const HowToPlayScreen = lazy(() => import('./Screens/HowToPlayScreen/HowToPlayScreen'));
const GameRulesScreen = lazy(() => import('./Screens/GameRulesScreen/GameRulesScreen'));
const SubmitCardsScreen = lazy(() => import('./Screens/SubmitCardsScreen/SubmitCardsScreen'));
const PrivacyScreen = lazy(() => import('./Screens/PrivacyScreen/PrivacyScreen'));
const ContentPolicyScreen = lazy(() => import('./Screens/ContentPolicyScreen/ContentPolicyScreen'));
const ModerationGuidelinesScreen = lazy(() => import('./Screens/ModerationGuidelinesScreen/ModerationGuidelinesScreen'));
const LicenseScreen = lazy(() => import('./Screens/LicenseScreen/LicenseScreen'));
const ProductsScreen = lazy(() => import('./Screens/ProductsScreen/ProductsScreen'));
const WhatsNewScreen = lazy(() => import('./Screens/WhatsNewScreen/WhatsNewScreen'));
const EightsScreen = lazy(() => import('./Screens/EightsScreen/EightsScreen'));
const FishScreen = lazy(() => import('./Screens/FishScreen/FishScreen'));
const PlayScreen = lazy(() => import('./Screens/PlayScreen/PlayScreen'));
const TvScreen = lazy(() => import('./Screens/TvScreen/TvScreen'));

// Routing
export const enum ROUTE_PARAM {
	PARTY_CODE = 'partyCode',
	DECK_ID = 'deckID',
}

export const enum ROUTE_PATH {
	HOME = '/',
	JOIN_PARTY = '/join',
	START_GAME = `/join/:${ROUTE_PARAM.PARTY_CODE}`,
	PLAYER_SELECTION = `/:${ROUTE_PARAM.PARTY_CODE}`,
	COMMUNITY_VOTING = '/community/cards',
	NEW_DECK = '/decks/new',
	DECK = `/decks/:${ROUTE_PARAM.DECK_ID}`,
	EDIT_DECK = `/decks/:${ROUTE_PARAM.DECK_ID}/edit`,
	MODERATOR_DASHBOARD = '/moderator',
	HOW_TO_PLAY = '/how-to-play',
	GAME_RULES = '/game-rules',
	SUBMIT_CARDS = '/submit-cards',
	PRIVACY = '/privacy',
	CONTENT_POLICY = '/content-policy',
	MODERATION_GUIDELINES = '/moderation-guidelines',
	LICENSE = '/license',
	PRODUCTS = '/products',
	WHATS_NEW = '/whats-new',
	PLAY = '/play',
	TV = `/tv/:${ROUTE_PARAM.PARTY_CODE}`,
	CRAZY_EIGHTS = `/eights/:${ROUTE_PARAM.PARTY_CODE}`,
	GO_FISH = `/fish/:${ROUTE_PARAM.PARTY_CODE}`,
}

const App = () => {
	return (
		<BrowserRouter
			future={{
				v7_startTransition: true,
				v7_relativeSplatPath: true,
			}}
		>
			<div className="flex flex-col flex-1">
				<ConnectionBanner />
				<RouteErrorBoundary>
				<Suspense fallback={<div>Loading...</div>}>
					<Routes>
					<Route
						path={`${ROUTE_PATH.HOME}`}
						element={<HomeScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.START_GAME}`}
						element={<StartGameScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.JOIN_PARTY}`}
						element={<JoinPartyScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.COMMUNITY_VOTING}`}
						element={<CommunityVotingScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.NEW_DECK}`}
						element={<DeckEditorScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.DECK}`}
						element={<DeckScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.EDIT_DECK}`}
						element={<DeckEditorScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.MODERATOR_DASHBOARD}`}
						element={<ModeratorDashboard/>}
					/>
					<Route
						path={`${ROUTE_PATH.HOW_TO_PLAY}`}
						element={<HowToPlayScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.GAME_RULES}`}
						element={<GameRulesScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.SUBMIT_CARDS}`}
						element={<SubmitCardsScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.PRIVACY}`}
						element={<PrivacyScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.CONTENT_POLICY}`}
						element={<ContentPolicyScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.MODERATION_GUIDELINES}`}
						element={<ModerationGuidelinesScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.LICENSE}`}
						element={<LicenseScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.PRODUCTS}`}
						element={<ProductsScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.WHATS_NEW}`}
						element={<WhatsNewScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.PLAY}`}
						element={<PlayScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.TV}`}
						element={<TvScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.CRAZY_EIGHTS}`}
						element={<EightsScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.GO_FISH}`}
						element={<FishScreen/>}
					/>
					<Route
						path={`${ROUTE_PATH.PLAYER_SELECTION}`}
						element={<PlayerSelectionScreen/>}
					/>
				</Routes>
			</Suspense>
				</RouteErrorBoundary>
			</div>
		</BrowserRouter>
	);
}

export default App;
