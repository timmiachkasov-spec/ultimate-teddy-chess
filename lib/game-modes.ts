export const GAME_MODES = [
 {id:'teddychess',name:'TeddyChess',description:'Original chess. Standard moves and rules.'},
 {id:'teddy960',name:'TeddyChess 960',description:'Symmetrical random back ranks. Bishops on opposite colors; king between rooks. Castle by dragging your king onto the rook.'},
 {id:'secret',name:'Secret Identity TeddyChess',description:'Opponent pieces appear as question marks. Rearrange your back rank, then both players lock in. No castling.'},
 {id:'trapdoor',name:'Trapdoor TeddyChess',description:'Every 12 individual moves the outer ring falls away. Pieces on it vanish, including kings! Pawns promote at the new edge.'},
 {id:'chaotic',name:'Chaotic TeddyChess',description:'A four-sided die unleashes queen gambles, piece wheels, treaties and blocks every seven moves.'},
] as const;
export type GameMode=typeof GAME_MODES[number]['id']|'xiangqi';
export type VariantMode=Exclude<GameMode,'teddychess'>;
export const DEFAULT_GAME_MODE:GameMode='teddychess';
export function isGameMode(value:unknown):value is GameMode{return value==='xiangqi'||GAME_MODES.some(mode=>mode.id===value);}
export const modeName=(mode:GameMode)=>mode==='xiangqi'?'Xiang-Qi (retired)':GAME_MODES.find(m=>m.id===mode)?.name??'TeddyChess';
