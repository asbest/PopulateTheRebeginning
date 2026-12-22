export function mulberry32(a) {
    return function() {
      var t = a += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
}

// Shared by the streaming worker and the incremental main-thread fallback.
// Keep the original iteration order, jitter and shuffle for every seed.
export function* flowerSites(kernel,simplex,cx,cz,size,water,colors,centers,work=null){
    const {getHeight,landscapeOpening,landscapeMoisture}=kernel;
    const offX=cx*size,offZ=cz*size;
    // Generate large coherent flower fields
    const spacing = 0.68;
    const flowerDataList = [];
    const flowerRandom=mulberry32(((cx*374761393)^(cz*668265263)^0x6d2b79f5)>>>0);
    for(let x = -size/2; x < size/2; x += spacing) {
        if(work?.expired())yield;
        for(let z = -size/2; z < size/2; z += spacing) {
            // Use simplex noise to determine if this spot is part of a flower field
            const worldX = x + offX;
            const worldZ = z + offZ;

            // Generate field mask (low frequency for large fields)
            const fieldNoise = simplex.noise2D(worldX * 0.03, worldZ * 0.03);

            // A broad, coherent mask places several meadow pockets across each grassy slope.
            if(fieldNoise > 0.28) {
                // Flower meadows need an open canopy and enough moisture.
                const opening=landscapeOpening(worldX,worldZ),moisture=landscapeMoisture(worldX,worldZ);
                if(opening<.32||moisture<.18||flowerRandom()>.43+.5*opening)continue;

                // Add some jitter to grid so they don't look perfectly aligned
                const jx = worldX + (flowerRandom()-0.5) * spacing * 0.8;
                const jz = worldZ + (flowerRandom()-0.5) * spacing * 0.8;

                const h = getHeight(jx, jz);

                // Only on grassy plains/hills
                if(h > water + 0.5 && h < 11.5) {
                    // Use another noise layer to determine color patches (coherent colors)
                    const colorNoise = simplex.noise2D(jx * 0.05 + 100, jz * 0.05 + 100);
                    // Map noise [-1, 1] to array index
                    const normalizedColor = (colorNoise + 1.0) / 2.0; // 0 to 1
                    let cIndex = Math.floor(normalizedColor * colors+(flowerRandom()-.5)*2.4);
                    cIndex = Math.max(0, Math.min(colors - 1, cIndex));

                    const scaleFactor = 0.52 + flowerRandom() * 0.95;
                    const isTulip=flowerRandom()<.34;
                    const petalCount=isTulip ? (flowerRandom()<.45?4:5) : [5,7,9][Math.floor(flowerRandom()*3)];

                    flowerDataList.push({
                        x: jx, z: jz, h: h,
                        scaleFactor: scaleFactor,
                        cIndex: cIndex,
                        isTulip,petalCount,
                        petalWidth:.72+flowerRandom()*.58,
                        petalLength:.78+flowerRandom()*.56,
                        centerTone:Math.floor(flowerRandom()*centers),
                        rotY: flowerRandom() * Math.PI * 2,
                        rotZ: (flowerRandom() - 0.5) * 0.4,
                        rotX: (flowerRandom() - 0.5) * 0.4
                    });
                }
            }
        }
    }
    // Keep dense meadows affordable on mobile without losing the wider flower palette.
    for(let i=flowerDataList.length-1;i>0;i--){
        const j=Math.floor(flowerRandom()*(i+1));
        [flowerDataList[i],flowerDataList[j]]=[flowerDataList[j],flowerDataList[i]];
    }
    flowerDataList.length=Math.min(flowerDataList.length,280);

    return flowerDataList;
}
