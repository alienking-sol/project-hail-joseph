// Fake /liveclientdata/allgamedata payload shaped like Riot's real one.
function player(name, champ, key, team, position, o) {
  o = o || {};
  return {
    riotId: name, summonerName: name.split('#')[0], championName: champ,
    rawChampionName: 'game_character_displayname_' + key, team, position,
    level: o.level || 9, isDead: !!o.isDead, respawnTimer: o.respawn || 0,
    items: o.items || [{ itemID: 1055, price: 450, count: 1 }],
    scores: Object.assign({ kills: 0, deaths: 0, assists: 0, creepScore: 80, wardScore: 8 }, o.scores || {}),
    summonerSpells: { summonerSpellOne: { displayName: position === 'JUNGLE' ? 'Smite' : 'Flash' }, summonerSpellTwo: { displayName: 'Flash' } },
  };
}

function game(over) {
  over = over || {};
  const t = over.time || 600;
  return {
    activePlayer: { riotId: 'Foster#NA1', summonerName: 'Foster', level: 9, currentGold: over.gold || 400,
      championStats: { currentHealth: over.hp != null ? over.hp : 900, maxHealth: 1000 } },
    allPlayers: [
      player('Foster#NA1', 'Kayle', 'Kayle', 'ORDER', 'TOP', { scores: { kills: 2, deaths: 1, creepScore: over.cs || 70 } }),
      player('A2#1', 'Lee Sin', 'LeeSin', 'ORDER', 'JUNGLE'),
      player('A3#1', 'Ahri', 'Ahri', 'ORDER', 'MIDDLE', { scores: { kills: 1 } }),
      player('A4#1', 'Jinx', 'Jinx', 'ORDER', 'BOTTOM'),
      player('A5#1', 'Thresh', 'Thresh', 'ORDER', 'UTILITY'),
      player('E1#1', 'Darius', 'Darius', 'CHAOS', 'TOP', Object.assign({ scores: { creepScore: 75 } }, over.opp || {})),
      player('E2#1', "Kha'Zix", 'Khazix', 'CHAOS', 'JUNGLE', over.jg || {}),
      player('E3#1', 'Fizz', 'Fizz', 'CHAOS', 'MIDDLE', over.e3 || {}),
      player('E4#1', "Kai'Sa", 'Kaisa', 'CHAOS', 'BOTTOM', over.e4 || {}),
      player('E5#1', 'Nautilus', 'Nautilus', 'CHAOS', 'UTILITY'),
    ],
    events: { Events: over.events || [{ EventID: 0, EventName: 'GameStart', EventTime: 0 }] },
    gameData: { gameMode: 'CLASSIC', gameTime: t, mapNumber: 11 },
  };
}

module.exports = { game };
