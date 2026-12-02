# pets

- `kaczkawu_dog.png` (in this folder): **Yuki, special pet, reserved.** A one-off gift to the user **KaczkaWu** (the owner's girlfriend). Do not put it in any drop table, shop or random reward. Wired: `src/catalog/pets.ts` (the pet), `src/lib/offline/pets.ts` (the server grants it to the account in `YUKI_GRANT_USER_ID`, once), `src/components/game/pets/PetSprite.tsx` (walks around the castle and talks).

## Pets that deeds unlock

Walking sprite sheets of the four deed pets, all in `PETS` (`src/catalog/pets.ts`): a pet is granted when its deed tier is earned (`src/catalog/achievementsPets.ts`, `grantDeedPets` in `src/lib/offline/pets.ts`) and drawn from its sheet by `PetPicture`.

| File | What | Frames | Unlocked by |
| ---- | ---- | ------ | ----------- |
| `dachshund_walk.png` | a dachshund, jumping, walking and running | 8 of 64x64 in a row | 1,000 rocks broken (Rockhound) |
| `cat_walk.png` | a brown cat, walking | 8 of 64x64 in a row | 3,000 chests opened (Treasure Seeker) |
| `hamster_walk.png` | a hamster, walking | 8 of 64x64 in a row | 250,000 units sold (Hoarder's Friend) |
| `rabbit_sheet.png` | a white rabbit | 6 of 32x32 (3 x 2); the top row of 3 is the walk | 25 deed tiers claimed (Good Deeds) |
