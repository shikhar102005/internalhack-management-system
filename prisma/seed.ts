import 'dotenv/config';
import { getPrisma, disconnectPrisma } from '../src/lib/prisma.js';
import type { NavNodeType, NavEdgeType, PlatformModule } from '../src/generated/prisma/enums.js';

const ALL_MODULES: PlatformModule[] = [
  'DINING',
  'UTILITIES',
  'ACADEMICS',
  'NAVIGATION',
  'TRANSPORT',
  'EVENTS',
  'SERVICES',
  'INTEGRATION',
];

async function main(): Promise<void> {
  const prisma = getPrisma();

  // 1. Seed Demo Users (Student, Club Admin, Staff)
  const student = await prisma.userProfile.upsert({
    where: { vitEmail: 'aarav.sharma2025@vitstudent.ac.in' },
    update: {},
    create: {
      supabaseUserId: '00000000-0000-4000-8000-000000000101',
      regNo: '23BCE1042',
      vitEmail: 'aarav.sharma2025@vitstudent.ac.in',
      fullName: 'Aarav Sharma',
      phone: '+91-9876543210',
      role: 'STUDENT',
      branch: 'B.Tech CSE Core',
      semester: 5,
      hostelBlock: 'MH-Q',
      roomNumber: '412',
      vtopSyncedAt: new Date(),
      autofillData: {
        regNo: '23BCE1042',
        fullName: 'Aarav Sharma',
        branch: 'B.Tech CSE Core',
        school: 'SCOPE',
        proctorName: 'Dr. Kavitha Nair',
        parentPhone: '+91-9811122233',
      },
    },
  });

  const peerStudent = await prisma.userProfile.upsert({
    where: { vitEmail: 'diya.menon2025@vitstudent.ac.in' },
    update: {},
    create: {
      supabaseUserId: '00000000-0000-4000-8000-000000000102',
      regNo: '23BCE1189',
      vitEmail: 'diya.menon2025@vitstudent.ac.in',
      fullName: 'Diya Menon',
      phone: '+91-9876500112',
      role: 'STUDENT',
      branch: 'B.Tech CSE AI & ML',
      semester: 5,
      hostelBlock: 'LH-G',
      roomNumber: '208',
    },
  });

  const clubAdmin = await prisma.userProfile.upsert({
    where: { vitEmail: 'ieee.cs@vit.ac.in' },
    update: {},
    create: {
      supabaseUserId: '00000000-0000-4000-8000-000000000103',
      regNo: '22BCE0501',
      vitEmail: 'ieee.cs@vit.ac.in',
      fullName: 'IEEE CS Coordinator',
      role: 'CLUB_ADMIN',
      branch: 'B.Tech CSE',
      semester: 7,
    },
  });

  const staff = await prisma.userProfile.upsert({
    where: { vitEmail: 'campus.staff@vit.ac.in' },
    update: {},
    create: {
      supabaseUserId: '00000000-0000-4000-8000-000000000104',
      vitEmail: 'campus.staff@vit.ac.in',
      fullName: 'Ramesh Kumar (Campus Operations)',
      role: 'STAFF',
    },
  });

  for (const user of [student, peerStudent, clubAdmin, staff]) {
    for (let i = 0; i < ALL_MODULES.length; i++) {
      const mod = ALL_MODULES[i]!;
      await prisma.notificationPreference.upsert({
        where: { userId_module: { userId: user.id, module: mod } },
        update: {},
        create: {
          userId: user.id,
          module: mod,
          priorityRank: i + 1,
          isPriority: i < 3,
          isMuted: false,
          pushEnabled: true,
        },
      });
    }
  }

  // 2. Seed Campus Navigation Buildings & Multi-Floor Blueprint Graph (PRP & SJT)
  const prp = await prisma.building.upsert({
    where: { code: 'PRP' },
    update: {},
    create: {
      code: 'PRP',
      name: 'Pearl Research Park (PRP)',
      description: 'Large multi-wing academic & research block',
      latitude: 12.9718,
      longitude: 79.1636,
      totalFloors: 4,
    },
  });

  const sjt = await prisma.building.upsert({
    where: { code: 'SJT' },
    update: {},
    create: {
      code: 'SJT',
      name: 'Silver Jubilee Tower (SJT)',
      description: 'SCOPE & SENSE primary academic tower',
      latitude: 12.9709,
      longitude: 79.1639,
      totalFloors: 7,
    },
  });

  const prpFloor0 = await prisma.floor.upsert({
    where: { buildingId_floorNumber: { buildingId: prp.id, floorNumber: 0 } },
    update: {},
    create: {
      buildingId: prp.id,
      floorNumber: 0,
      label: 'Ground Floor',
      blueprintUrl: 'https://campus-media.local/blueprints/prp-floor-0.svg',
      widthPx: 1200,
      heightPx: 800,
    },
  });

  const prpFloor2 = await prisma.floor.upsert({
    where: { buildingId_floorNumber: { buildingId: prp.id, floorNumber: 2 } },
    update: {},
    create: {
      buildingId: prp.id,
      floorNumber: 2,
      label: 'Second Floor',
      blueprintUrl: 'https://campus-media.local/blueprints/prp-floor-2.svg',
      widthPx: 1200,
      heightPx: 800,
    },
  });

  const sjtFloor0 = await prisma.floor.upsert({
    where: { buildingId_floorNumber: { buildingId: sjt.id, floorNumber: 0 } },
    update: {},
    create: {
      buildingId: sjt.id,
      floorNumber: 0,
      label: 'Ground Floor',
      blueprintUrl: 'https://campus-media.local/blueprints/sjt-floor-0.svg',
      widthPx: 1000,
      heightPx: 750,
    },
  });

  async function upsertNode(
    floorId: string,
    code: string,
    label: string,
    type: NavNodeType,
    x: number,
    y: number
  ) {
    return prisma.navNode.upsert({
      where: { floorId_code: { floorId, code } },
      update: {},
      create: {
        floorId,
        code,
        label,
        type,
        x,
        y,
        searchableText: `${code} ${label} ${type}`.toLowerCase(),
      },
    });
  }

  async function connectBidirectional(
    fromId: string,
    toId: string,
    distanceMeters: number,
    edgeType: NavEdgeType,
    isAccessible: boolean
  ) {
    await prisma.navEdge.upsert({
      where: { fromNodeId_toNodeId: { fromNodeId: fromId, toNodeId: toId } },
      update: {},
      create: { fromNodeId: fromId, toNodeId: toId, distanceMeters, edgeType, isAccessible },
    });
    await prisma.navEdge.upsert({
      where: { fromNodeId_toNodeId: { fromNodeId: toId, toNodeId: fromId } },
      update: {},
      create: { fromNodeId: toId, toNodeId: fromId, distanceMeters, edgeType, isAccessible },
    });
  }

  const prpEntrance = await upsertNode(prpFloor0.id, 'PRP-MAIN-ENT', 'PRP Main Entrance', 'ENTRANCE', 100, 400);
  const prpLobby = await upsertNode(prpFloor0.id, 'PRP-G-LOBBY', 'Ground Atrium', 'CORRIDOR', 300, 400);
  const prpStairs0 = await upsertNode(prpFloor0.id, 'PRP-STAIRS-G', 'Central Stairs (Ground)', 'STAIRS', 420, 320);
  const prpLift0 = await upsertNode(prpFloor0.id, 'PRP-LIFT-G', 'East Lift Lobby (Ground)', 'LIFT', 540, 480);
  const prpLab0 = await upsertNode(prpFloor0.id, 'PRP-G12', 'Robotics & IoT Lab', 'LAB', 720, 360);

  const prpStairs2 = await upsertNode(prpFloor2.id, 'PRP-STAIRS-2', 'Central Stairs (2nd Floor)', 'STAIRS', 420, 320);
  const prpLift2 = await upsertNode(prpFloor2.id, 'PRP-LIFT-2', 'East Lift Lobby (2nd Floor)', 'LIFT', 540, 480);
  const prpCorridor2 = await upsertNode(prpFloor2.id, 'PRP-2-CORR', '2nd Floor West Wing Corridor', 'CORRIDOR', 640, 320);
  const prpRoom214 = await upsertNode(prpFloor2.id, 'PRP-214', 'Classroom PRP-214', 'ROOM', 850, 280);
  const prpCabin209 = await upsertNode(prpFloor2.id, 'PRP-209-FAC', 'Dr. Kavitha Nair Cabin (209)', 'FACULTY_CABIN', 880, 420);

  await connectBidirectional(prpEntrance.id, prpLobby.id, 18, 'CORRIDOR', true);
  await connectBidirectional(prpLobby.id, prpStairs0.id, 14, 'CORRIDOR', true);
  await connectBidirectional(prpLobby.id, prpLift0.id, 24, 'CORRIDOR', true);
  await connectBidirectional(prpLobby.id, prpLab0.id, 35, 'CORRIDOR', true);
  await connectBidirectional(prpStairs0.id, prpStairs2.id, 12, 'STAIRS', false);
  await connectBidirectional(prpLift0.id, prpLift2.id, 10, 'LIFT', true);
  await connectBidirectional(prpStairs2.id, prpCorridor2.id, 16, 'CORRIDOR', true);
  await connectBidirectional(prpLift2.id, prpCorridor2.id, 15, 'CORRIDOR', true);
  await connectBidirectional(prpCorridor2.id, prpRoom214.id, 20, 'CORRIDOR', true);
  await connectBidirectional(prpCorridor2.id, prpCabin209.id, 22, 'CORRIDOR', true);

  const sjtEnt = await upsertNode(sjtFloor0.id, 'SJT-ENT', 'SJT Main Entrance', 'ENTRANCE', 120, 350);
  const sjtSmartLab = await upsertNode(sjtFloor0.id, 'SJT-G04', 'Smart Classroom SJT-G04', 'ROOM', 420, 350);
  await connectBidirectional(sjtEnt.id, sjtSmartLab.id, 28, 'CORRIDOR', true);

  // 3. Seed Messes, Menus, Queue Snapshots, and Notification-Based Mess Credit Marketplace
  const darlingMess = await prisma.mess.upsert({
    where: { code: 'DARLING-SPEC' },
    update: {},
    create: {
      code: 'DARLING-SPEC',
      name: 'Darling Special Mess',
      block: 'MH-L Block',
      type: 'SPECIAL',
      timings: {
        breakfast: '07:00 - 09:00',
        lunch: '12:00 - 14:15',
        snacks: '16:30 - 17:45',
        dinner: '19:30 - 21:30',
      },
    },
  });

  const zenithMess = await prisma.mess.upsert({
    where: { code: 'ZENITH-NV' },
    update: {},
    create: {
      code: 'ZENITH-NV',
      name: 'Zenith Non-Veg Mess',
      block: 'MH-Q Block',
      type: 'NON_VEG',
      timings: {
        breakfast: '07:00 - 09:00',
        lunch: '12:00 - 14:15',
        snacks: '16:30 - 17:45',
        dinner: '19:30 - 21:30',
      },
    },
  });

  // Paid Messes (L-paid, K-paid, F-paid, T-paid)
  const paidMessTimings = {
    breakfast: '07:00 - 09:30',
    lunch: '12:00 - 14:30',
    snacks: '16:30 - 18:00',
    dinner: '19:30 - 21:45',
  };

  const paidMessSpecs = [
    { code: 'L-PAID', name: 'L-Block Paid Mess', block: 'MH-L Block' },
    { code: 'K-PAID', name: 'K-Block Paid Mess', block: 'MH-K Block' },
    { code: 'F-PAID', name: 'F-Block Paid Mess', block: 'LH-F Block' },
    { code: 'T-PAID', name: 'T-Block Paid Mess', block: 'MH-T Block' },
  ] as const;

  const paidMesses = await Promise.all(
    paidMessSpecs.map((spec) =>
      prisma.mess.upsert({
        where: { code: spec.code },
        update: {},
        create: {
          code: spec.code,
          name: spec.name,
          block: spec.block,
          type: 'PAID',
          timings: paidMessTimings,
        },
      })
    )
  );

  // VIT Vellore Campus Restaurants & Food Courts
  const restaurantSpecs = [
    {
      code: 'DARLING-FC',
      name: 'Darling Food Court (FC)',
      block: 'Near TT / SJT',
      type: 'FOOD_PARK' as const,
      timings: { morning: '08:00 - 11:30', lunch: '11:30 - 16:00', evening: '16:00 - 21:30' },
    },
    {
      code: 'FOOD-PARK',
      name: 'Food Park (Foodcy)',
      block: 'MH-L / K Block Area',
      type: 'FOOD_PARK' as const,
      timings: { morning: '08:00 - 12:00', lunch: '12:00 - 16:00', dinner: '16:00 - 22:30' },
    },
    {
      code: 'GDN-CANTEEN',
      name: 'GDN Canteen',
      block: 'GDN Block',
      type: 'RESTAURANT' as const,
      timings: { allDay: '07:30 - 19:30' },
    },
    {
      code: 'DOMINOS-SJT',
      name: "Domino's Pizza",
      block: 'Near SJT',
      type: 'RESTAURANT' as const,
      timings: { allDay: '11:00 - 22:30' },
    },
    {
      code: 'DC-BAKERY',
      name: 'DC Bakery & Cafe',
      block: 'Near TT',
      type: 'RESTAURANT' as const,
      timings: { allDay: '08:00 - 21:00' },
    },
    {
      code: 'MADRAS-COFFEE',
      name: 'Madras Coffee House',
      block: 'Main Campus Walkway',
      type: 'RESTAURANT' as const,
      timings: { allDay: '07:30 - 20:30' },
    },
    {
      code: 'GOOD-VIBES',
      name: 'Good Vibes Cafe',
      block: 'Near LH-F Block',
      type: 'RESTAURANT' as const,
      timings: { allDay: '09:00 - 21:30' },
    },
    {
      code: 'NESCAFE-SJT',
      name: 'Nescafe Kiosk',
      block: 'SJT / PRP Courtyard',
      type: 'RESTAURANT' as const,
      timings: { allDay: '08:00 - 20:00' },
    },
    {
      code: 'SRRC-DINING',
      name: 'SRRC Mess & Dining',
      block: 'MH-L / K Block Area',
      type: 'RESTAURANT' as const,
      timings: { breakfast: '07:30 - 09:30', lunch: '12:00 - 14:30', dinner: '19:30 - 21:30' },
    },
  ];

  await Promise.all(
    restaurantSpecs.map((spec) =>
      prisma.mess.upsert({
        where: { code: spec.code },
        update: {},
        create: spec,
      })
    )
  );

  // Seed initial Paid Mess credit balances for demo students
  const initialBalances = [
    { userId: student.id, messId: paidMesses[0]!.id, remainingCredits: 18 },
    { userId: student.id, messId: paidMesses[1]!.id, remainingCredits: 12 },
    { userId: student.id, messId: paidMesses[3]!.id, remainingCredits: 6 },
    { userId: peerStudent.id, messId: paidMesses[2]!.id, remainingCredits: 22 },
    { userId: peerStudent.id, messId: paidMesses[0]!.id, remainingCredits: 9 },
  ];

  await Promise.all(
    initialBalances.map((bal) =>
      prisma.messCreditBalance.upsert({
        where: { userId_messId: { userId: bal.userId, messId: bal.messId } },
        update: {},
        create: bal,
      })
    )
  );

  for (const day of [1, 2, 3, 4, 5]) {
    await prisma.messMenu.upsert({
      where: { messId_dayOfWeek_mealType: { messId: darlingMess.id, dayOfWeek: day, mealType: 'LUNCH' } },
      update: {},
      create: {
        messId: darlingMess.id,
        dayOfWeek: day,
        mealType: 'LUNCH',
        items: ['Phulka', 'Paneer Butter Masala', 'Jeera Rice', 'Dal Tadka', 'Gulab Jamun'],
      },
    });
    await prisma.messMenu.upsert({
      where: { messId_dayOfWeek_mealType: { messId: zenithMess.id, dayOfWeek: day, mealType: 'DINNER' } },
      update: {},
      create: {
        messId: zenithMess.id,
        dayOfWeek: day,
        mealType: 'DINNER',
        items: ['Chapati', 'Chicken Curry', 'Veg Pulao', 'Raita'],
      },
    });
  }

  const existingQueue = await prisma.messQueueSnapshot.count({ where: { messId: darlingMess.id } });
  if (existingQueue === 0) {
    await prisma.messQueueSnapshot.create({
      data: {
        messId: darlingMess.id,
        reportedByUserId: staff.id,
        estimatedWaitMinutes: 7,
        crowdLevel: 'LOW',
        source: 'STAFF',
      },
    });
  }

  const existingListing = await prisma.messCreditListing.count({ where: { messId: darlingMess.id } });
  if (existingListing === 0) {
    await prisma.messCreditListing.create({
      data: {
        sellerId: peerStudent.id,
        messId: darlingMess.id,
        mealType: 'DINNER',
        validDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
        creditsCount: 1,
        askingPriceInr: 75,
        notes: 'Not eating at mess tonight — ping me inside inquiry chat before 7 PM.',
        contactHint: 'Prefer in-app inquiry thread or MH/LH gate meetup',
        status: 'OPEN',
      },
    });
  }

  const existingWatch = await prisma.messCreditWatch.count({ where: { userId: student.id } });
  if (existingWatch === 0) {
    await prisma.messCreditWatch.create({
      data: {
        userId: student.id,
        messId: darlingMess.id,
        maxPriceInr: 90,
        isActive: true,
      },
    });
  }

  // 4. Seed Courses, Timetable Slots, Shared Notes & Study Groups
  const courseOs = await prisma.course.upsert({
    where: { code: 'BCSE302L' },
    update: {},
    create: { code: 'BCSE302L', title: 'Database Systems', credits: 3 },
  });

  const courseAi = await prisma.course.upsert({
    where: { code: 'BCSE306L' },
    update: {},
    create: { code: 'BCSE306L', title: 'Artificial Intelligence', credits: 3 },
  });

  const existingSlots = await prisma.timetableSlot.count({ where: { userId: student.id } });
  if (existingSlots === 0) {
    await prisma.timetableSlot.createMany({
      data: [
        {
          userId: student.id,
          courseId: courseOs.id,
          slotCode: 'A1',
          dayOfWeek: 1,
          startMinute: 480, // 08:00
          endMinute: 530, // 08:50
          roomCode: 'PRP-214',
          facultyName: 'Dr. Kavitha Nair',
        },
        {
          userId: student.id,
          courseId: courseAi.id,
          slotCode: 'D1',
          dayOfWeek: 1,
          startMinute: 660, // 11:00 (leaves 08:50 - 11:00 free!)
          endMinute: 710,
          roomCode: 'SJT-G04',
          facultyName: 'Prof. Arvind Krishnan',
        },
      ],
    });
  }

  const existingNotes = await prisma.sharedNote.count({ where: { courseId: courseOs.id } });
  if (existingNotes === 0) {
    await prisma.sharedNote.createMany({
      data: [
        {
          uploaderId: peerStudent.id,
          courseId: courseOs.id,
          facultyName: 'Dr. Kavitha Nair',
          title: 'Module 3: Normalization & BCNF Solved Examples',
          moduleTag: 'Module 3',
          fileUrl: 'https://campus-media.local/notes/bcse302l-mod3-kavitha.pdf',
          upvoteCount: 14,
        },
        {
          uploaderId: clubAdmin.id,
          courseId: courseOs.id,
          facultyName: 'Prof. Rajeshwar Rao',
          title: 'Module 3: Concurrency Control & Two-Phase Locking',
          moduleTag: 'Module 3',
          fileUrl: 'https://campus-media.local/notes/bcse302l-mod3-rajeshwar.pdf',
          upvoteCount: 9,
        },
      ],
    });
  }

  const existingGroups = await prisma.studyGroup.count({ where: { courseId: courseOs.id } });
  if (existingGroups === 0) {
    await prisma.studyGroup.create({
      data: {
        courseId: courseOs.id,
        creatorId: peerStudent.id,
        name: 'DBMS CAT-2 Revision Squad',
        description: 'Solving past SQL & transaction isolation problems together.',
        dayOfWeek: 1,
        startMinute: 540, // 09:00 - 10:30 (matches Aarav's Monday free slot!)
        endMinute: 630,
        location: 'Periyar Central Library 2nd Floor',
        maxMembers: 8,
      },
    });
  }

  // 5. Seed Lost & Found (overlapping pair), Marketplace & Collaborators
  const existingLf = await prisma.lostFoundItem.count();
  if (existingLf === 0) {
    await prisma.lostFoundItem.create({
      data: {
        reporterId: student.id,
        kind: 'LOST',
        title: 'Black Sony WH-1000XM4 Headphones Case',
        description: 'Left matte black Sony headphone case near PRP 214 after morning lecture.',
        category: 'ELECTRONICS',
        buildingId: prp.id,
        locationNote: 'Outside PRP-214 bench',
        status: 'OPEN',
      },
    });
    await prisma.marketplaceItem.create({
      data: {
        sellerId: peerStudent.id,
        title: 'Casio fx-991EX Scientific Calculator',
        description: 'Barely used, original cover included.',
        category: 'ACADEMIC_GEAR',
        priceInr: 750,
        isExchange: false,
        condition: 'LIKE_NEW',
      },
    });
    await prisma.collaboratorPost.create({
      data: {
        authorId: student.id,
        title: 'Frontend Developer Needed for Campus Nav Web App',
        description: 'Building React + SVG floor map viewer on top of our Fastify indoor routing API.',
        domain: 'WEB_DEV',
        skillsNeeded: ['React', 'TypeScript', 'Tailwind'],
        teamSizeMax: 4,
      },
    });
  }

  // 6. Seed Static Campus Transport Routes (NO live shuttle tracking)
  const existingRoutes = await prisma.transportRoute.count();
  if (existingRoutes === 0) {
    await prisma.transportRoute.createMany({
      data: [
        {
          name: 'Main Gate — Katpadi Railway Station',
          origin: 'VIT Main Gate',
          destination: 'Katpadi Jn Railway Station',
          scheduleTimes: ['06:30', '08:00', '10:30', '13:30', '16:30', '19:30', '21:30'],
          notes: 'Approx 12 mins via Chittoor Bus Stand road',
        },
        {
          name: 'PRP Loop — Men Hostel Main Gate',
          origin: 'Pearl Research Park',
          destination: 'MH Gate / Foodies',
          scheduleTimes: ['08:15', '09:15', '12:45', '14:00', '17:15', '18:30'],
          notes: 'Static timetable reference only',
        },
      ],
    });
  }

  // 7. Seed Clubs, Events, Meetups, Laundry & Campus Facilities
  const ieeeClub = await prisma.club.upsert({
    where: { name: 'IEEE Computer Society VIT' },
    update: {},
    create: {
      name: 'IEEE Computer Society VIT',
      category: 'TECHNICAL',
      description: 'Flagship student technical chapter driving hackathons and open-source engineering.',
      adminUserId: clubAdmin.id,
    },
  });

  const existingEvents = await prisma.campusEvent.count();
  if (existingEvents === 0) {
    await prisma.campusEvent.create({
      data: {
        clubId: ieeeClub.id,
        title: 'IEEE CS Internal Hackathon Pitch Showcase',
        description: 'Track 03 Campus Innovation live demo and judging round.',
        venue: 'PRP-214 Auditorium Wing',
        buildingId: prp.id,
        startsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
        endsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000 + 3 * 60 * 60 * 1000),
        capacity: 120,
        registrationUrl: 'https://vtop.vit.ac.in/events/ieee-cs-internal-hack',
        isInternalRegistration: true,
      },
    });
  }

  const existingMeetups = await prisma.meetup.count();
  if (existingMeetups === 0) {
    await prisma.meetup.create({
      data: {
        creatorId: peerStudent.id,
        title: 'Saturday IMAX Movie Outing',
        category: 'MOVIE',
        location: 'VIT Main Gate Assemble Point',
        meetupAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
        maxPeople: 6,
        notes: 'Splitting cab fare from Main Gate',
      },
    });
  }

  await prisma.laundryFacility.upsert({
    where: { code: 'MH-Q-LAUNDRY' },
    update: {},
    create: {
      code: 'MH-Q-LAUNDRY',
      name: 'MH-Q Block Automated Laundry',
      blockCode: 'MH-Q',
      totalMachines: 12,
      availableMachines: 5,
      status: 'AVAILABLE',
      source: 'AUTOMATED',
      updatedByUserId: staff.id,
    },
  });

  await prisma.laundryFacility.upsert({
    where: { code: 'LH-G-LAUNDRY' },
    update: {},
    create: {
      code: 'LH-G-LAUNDRY',
      name: 'LH-G Block Laundry Room',
      blockCode: 'LH-G',
      totalMachines: 8,
      availableMachines: 2,
      status: 'BUSY',
      source: 'STAFF',
      updatedByUserId: staff.id,
    },
  });

  const existingFacilities = await prisma.campusFacility.count();
  if (existingFacilities === 0) {
    await prisma.campusFacility.createMany({
      data: [
        {
          name: 'DC Bakery & Cafe',
          category: 'CAFE',
          buildingId: sjt.id,
          locationText: 'Behind SJT Ground Lawn',
          openHours: '08:00 - 21:00',
          isAvailable: true,
        },
        {
          name: 'Outdoor Basketball Court 1',
          category: 'SPORTS_COURT',
          locationText: 'Near TT Annex',
          openHours: '06:00 - 21:30',
          isAvailable: true,
        },
        {
          name: 'Periyar Central Library',
          category: 'LIBRARY',
          locationText: 'Central Campus Spine',
          openHours: '08:00 - 23:59',
          isAvailable: true,
        },
      ],
    });
  }

  await prisma.formTemplate.upsert({
    where: { code: 'NS_LEAVE_FORM' },
    update: {},
    create: {
      code: 'NS_LEAVE_FORM',
      title: 'Night Slip / Outing Request Form (NS Form)',
      description: 'Auto-filled from student VTOP profile for campus outing requests.',
      schemaJson: {
        requiredFields: ['regNo', 'fullName', 'branch', 'hostelBlock', 'roomNumber', 'phone', 'proctorName'],
      },
    },
  });

  console.info('VIT Unified Campus Platform seed completed cleanly.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
