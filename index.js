const express = require('express')
const cors = require('cors');
const app = express()
const port = process.env.PORT || 3000
const crypto = require('crypto');

const admin = require("firebase-admin");
require('dotenv').config()


const decoded = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decoded);

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});



function generateTrackingId() {
    const prefix = 'PRCL'; // your brand prefix

    const date = new Date()
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, ''); // YYYYMMDD

    const random = crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase(); // 6 chars

    return `${prefix}-${date}-${random}`;
}


app.use(express.json());
app.use(cors());

const verifyFBToken = async (req, res, next) => {
    const token = req.headers.authorization;
    if (!token) {
        return res.status(401).send({ message: 'unauthorized access' })
    }

    try {
        const idToken = token.replace('Bearer ', '').trim();
        const decoded = await admin.auth().verifyIdToken(idToken);
        console.log('decoded in the', decoded);
        req.decoded_email = decoded.email
        next();
    }
    catch (err) {
        return res.status(401).send({ message: ' unauthorized access' })
    }


}


const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const { workerData } = require('worker_threads');

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASSWORD}@cluster0.nhsmrac.mongodb.net/?appName=Cluster0`;

// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)
        await client.connect();


        const db = client.db('zap_shipt_db');
        const parcelsCollection = db.collection('parcels');
        const paymentCollection = db.collection('payments')
        const userCollection = db.collection('users')
        const trackingsCollection = db.collection('trackings')
        const ridersCollection = db.collection('riders');
        const fundingsCollection = db.collection('fundings');
        const donationRequestsCollection = db.collection('donationRequests');
        const volunteersCollection = db.collection('volunteers');




        // middle admin before allowing activity with database

        const verifyAdmin = async (req, res, next) => {
            const email = req.decoded_email;
            const query = { email };
            const user = await userCollection.findOne(query);

            if (!user || user.role !== 'admin') {
                return res.status(403).send({ message: 'forbidden activity' })
            }
            next();
        }

        const verifyVolunteerOrAdmin = async (req, res, next) => {
            const email = req.decoded_email;
            const user = await userCollection.findOne({ email });

            if (!user || (user.role !== 'admin' && user.role !== 'volunteer')) {
                return res.status(403).send({ message: 'forbidden access' });
            }
            next();
        };




        const logtracking = async (trackingId, status) => {
            const log = {
                trackingId,
                status,
                details: status.split('_').join(''),
                createdAt: new Date()
            }
            const result = await trackingsCollection.insertOne(log);
            return result;
        }


        // Users related api

        app.post('/users', async (req, res) => {
            const user = req.body;
            user.role = user.role || 'donor';
            user.createdAt = new Date();

            const email = user.email;
            const userExist = await userCollection.findOne({ email });

            if (userExist) {
                return res.send({ message: 'user exist' });
            }

            const result = await userCollection.insertOne(user);
            res.send(result);
        });


        // app.get('/users', verifyFBToken, verifyAdmin, async (req, res) => {
        //     const searchText = req.query.searchText;
        //     const query = {}
        //     if (searchText) {
        //         // query.displayName = {
        //         //     $regex: searchText,
        //         //     $options: 'i' 
        //         // };
        //         query.$or = [
        //             { displayName: { $regex: regex } },
        //             { email: { $regex: regex } }
        //         ];
        //     }

        //     const cursor = userCollection.find(query).sort({ createdAt: -1 }).limit(5);
        //     const result = await cursor.toArray();
        //     res.send(result);
        // })

        app.get('/users', verifyFBToken, verifyAdmin, async (req, res) => {
            const searchText = req.query.searchText;
            const query = {};

            if (searchText) {
                const regex = new RegExp(searchText, 'i');
                query.$or = [
                    { displayName: regex },
                    { email: regex }
                ];
            }

            const cursor = userCollection.find(query).sort({ createdAt: -1 });

            const result = await cursor.toArray();
            res.send(result);
        });


        // app.get('/users/:id', async (req, res) => {

        // })

        app.get('/users/:email/role', verifyFBToken, async (req, res) => {
            const email = req.params.email;

            if (email !== req.decoded_email) {
                return res.status(403).json({ message: 'forbidden' });
            }

            const user = await userCollection.findOne({ email });

            res.json({ role: user?.role || 'donor' });
        });

        app.patch('/users/:id/role', verifyFBToken, verifyAdmin, async (req, res) => {
            const id = req.params.id;
            const roleInfo = req.body;
            const query = { _id: new ObjectId(id) }
            const updatedDoc = {
                $set: {
                    role: roleInfo.role
                }
            }

            const result = await userCollection.updateOne(query, updatedDoc)
            res.send(result)
        })



        app.get('/parcels', async (req, res) => {
            const query = {};

            const { email, deliveryStatus } = req.query;


            if (email) {
                query.senderEmail = email;
            }

            if (deliveryStatus) {
                query.deliveryStatus = deliveryStatus
            }

            const option = { sort: { createdAt: -1 } }

            const cursor = parcelsCollection.find(query, option);
            const result = await cursor.toArray();
            res.send(result);
        })


        // TODO: rename this to n=be specific like 
        app.patch('/parcels/:id', async (req, res) => {
            const { riderId, riderName, riderEmail, trackingId } = req.body;
            const id = req.params.id;
            const query = { _id: new ObjectId(id) }

            const updatedDoc = {
                $set: {
                    deliveryStatus: 'driver_assigned',
                    riderId: riderId,
                    riderName: riderName,
                    riderEmail: riderEmail
                }
            }
            const result = await parcelsCollection.updateOne(query, updatedDoc)


            const riderQuery = { _id: new ObjectId(riderId) }
            const riderUpdatedDoc = {
                $set: {
                    workerStatus: 'in_delivery',
                }
            }
            const riderResult = await ridersCollection.updateOne(riderQuery, riderUpdatedDoc)

            logtracking(trackingId, 'driver_assigned')

            res.send(riderResult)
        })

        app.patch('/parcels/:id/status', async (req, res) => {
            const { deliveryStatus, riderId, trackingId } = req.body;
            const query = { _id: new ObjectId(req.params.id) }
            const updatedDoc = {
                $set: {
                    deliveryStatus: deliveryStatus

                }


            }

            if (deliveryStatus === 'parcel_delivered') {
                const riderQuery = { _id: new ObjectId(riderId) }
                const riderUpdatedDoc = {
                    $set: {
                        workerStatus: 'available',
                    }
                }
                const riderResult = await ridersCollection.updateOne(riderQuery, riderUpdatedDoc)

            }


            const result = await parcelsCollection.updateOne(query, updatedDoc)
            logtracking(trackingId, deliveryStatus)
            res.send(result)
        })

        app.get('/parcels/rider', async (req, res) => {
            const { riderEmail, deliveryStatus } = req.query;
            const query = {}

            if (riderEmail) {
                query.riderEmail = riderEmail
            }

            if (deliveryStatus !== 'parcel_deliverd') {
                query.deliveryStatus = { $in: ['driver_assigned', 'rider_arriving'] }
                query.deliveryStatus = { $nin: ['parcel_deliverd'] }
            }
            else {
                query.deliveryStatus = deliveryStatus;
            }

            const cursor = parcelsCollection.find(query)
            const result = await cursor.toArray();
            res.send(result);
        })

        app.get('/parcels/delivery-status/status', async (req, res) => {
            const pipeline = [
                {
                    $group: {
                        _id: '$deliveryStatus',
                        count: { $sum: 1 }
                    }
                },
                {
                    $project: {
                        status: '$_id',
                        count: 1,
                        // _id: 0
                    }
                }

            ]
            const result = await parcelsCollection.aggregate(pipeline).toArray();
            res.send(result)
        })

        app.get('/parcels/:id', async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) }
            const result = await parcelsCollection.findOne(query);
            res.send(result);
        })

        app.post('/parcels', async (req, res) => {
            const parcel = req.body;
            const trackingId = generateTrackingId()
            parcel.createdAt = new Date();
            parcel.trackingId = trackingId;

            logtracking(trackingId, 'parcel_created');
            const result = await parcelsCollection.insertOne(parcel);
            res.send(result);
        })

        app.delete('/parcels/:id', async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) };
            const result = await parcelsCollection.deleteOne(query);
            res.send(result);
        })




        app.post('/payment-checkout-session', async (req, res) => {
            const paymentInfo = req.body;
            const amount = parseInt(paymentInfo.cost) * 100;

            const session = await stripe.checkout.sessions.create({
                line_items: [
                    {
                        // Provide the exact Price ID (for example, price_1234) of the product you want to sell
                        price_data: {
                            currency: 'usd',
                            unit_amount: amount,
                            product_data: {
                                name: paymentInfo.parcelName
                            }
                        },
                        quantity: 1,
                    },
                ],

                customer_email: paymentInfo.senderEmail,
                metadata: {
                    parcelId: paymentInfo.parcelId,
                    trackingId: paymentInfo.trackingId
                },
                mode: 'payment',
                success_url: `${process.env.SITE_DOMAIN}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${process.env.SITE_DOMAIN}/dashboard/payment-cancelled`,
            });
            console.log(session);
            res.send({ url: session.url })

        })



        // PAYMENT related api
        // app.post('/create-checkout-session', async (req, res) => {
        //     const paymentInfo = req.body;
        //     const amount = parseInt(paymentInfo.cost) * 100;

        //     const session = await stripe.checkout.sessions.create({
        //         line_items: [
        //             {
        //                 // Provide the exact Price ID (for example, price_1234) of the product you want to sell
        //                 price_data: {
        //                     currency: 'usd',
        //                     unit_amount: amount,
        //                     product_data: {
        //                         name: paymentInfo.parcelName
        //                     }
        //                 },
        //                 quantity: 1,
        //             },
        //         ],

        //         customer_email: paymentInfo.senderEmail,
        //         metadata: {
        //             parcelId: paymentInfo.parcelId
        //         },
        //         mode: 'payment',
        //         success_url: `${process.env.SITE_DOMAIN}/dashboard/payment-success`,
        //         cancel_url: `${process.env.SITE_DOMAIN}/dashboard/payment-cancelled`,
        //     });
        //     console.log(session);
        //     res.send({ url: session.url })

        // })


        app.patch('/payment-success', async (req, res) => {
            const sessionId = req.query.session_id;

            const session = await stripe.checkout.sessions.retrieve(sessionId);

            const transectionId = session.payment_intent;
            const query = { transectionId: transectionId }

            const paymentExist = await paymentCollection.findOne(query)
            if (paymentExist) {
                return res.send({ message: 'already exist', transectionId, trackingId: paymentExist.trackingId })
            }

            console.log('session retrieve', session);

            const trackingId = session.metadata.trackingId;

            if (session.payment_status === 'paid') {
                const id = session.metadata.parcelId;
                const query = { _id: new ObjectId(id) }
                const update = {
                    $set: {
                        paymentStatus: 'paid',
                        deliveryStatus: 'pending-pickup'
                    }
                }
                const result = await parcelsCollection.updateOne(query, update);

                const payment = {
                    amount: session.amount_total / 100,
                    currency: session.currency,
                    customerEmail: session.customer_email,
                    parcelId: session.metadata.parcelId,
                    parcelName: session.metadata.parcelName,
                    transectionId: session.payment_intent,
                    paymentStatus: session.payment_status,
                    paidAt: new Date(),
                    trackingId: trackingId

                }

                if (session.payment_status === 'paid') {
                    const resultPayment = await paymentCollection.insertOne(payment)

                    logtracking(trackingId, 'parcel_paid')

                    return res.send({
                        success: true,
                        trackingId: trackingId,
                        transectionId: session.payment_intent,
                        modifyParcel: result,
                        paymentInfo: resultPayment
                    })
                }


            }
            return res.send({ success: true })

        })


        app.get('/payments', verifyFBToken, async (req, res) => {
            const email = req.query.email;
            const query = {}

            console.log('headers', req.headers);


            if (email) {
                query.customerEmail = email;
                if (email !== req.decoded_email) {
                    return res.status(403).send({ message: 'forbidden access' })
                }
            }
            const cursor = paymentCollection.find(query).sort({ paidAt: -1 });
            const result = await cursor.toArray();
            res.send(result);
        })

        // rider related

        app.get('/riders', async (req, res) => {
            const { status, district, workStatus } = req.query;
            const query = {}
            if (status) {
                query.status = status;
            }

            if (district) {
                query.district = district
            }

            if (workStatus) {
                query.workStatus = workStatus
            }

            const cursor = ridersCollection.find(query)
            const result = await cursor.toArray();
            res.send(result)
        })

        app.post('/riders', async (req, res) => {
            const rider = req.body;
            rider.status = 'pending';
            rider.createdAt = new Date();

            const result = await ridersCollection.insertOne(rider);
            res.send(result)
        })

        app.get('/riders/delivery-per-day', async (req, res) => {
            const email = req.query.email;
            const pipeline = [
                // 1️⃣ Match rider & delivered parcels
                {
                    $match: {
                        riderEmail: email,
                        deliveryStatus: 'parcel_delivered'
                    }
                },

                // 2️⃣ Join tracking collection
                {
                    $lookup: {
                        from: 'trackings',
                        localField: 'trackingId',
                        foreignField: 'trackingId',
                        as: 'parcel_trackings'
                    }
                },

                // 3️⃣ Flatten tracking array
                {
                    $unwind: '$parcel_trackings'
                },

                // 4️⃣ Ensure tracking is delivered
                {
                    $match: {
                        'parcel_trackings.status': 'parcel_delivered'
                    }
                },

                // 5️⃣ Group by delivery date
                {
                    $addField: {
                        deliveryDay: {
                            $dateToString: {
                                format: '%Y-%m-%d',
                                date: '$parcel_trackings.crea tedAt' // delivery date field
                            }
                        }
                    }
                },
                {
                    $group: {
                        _id: '$deliveryDay',
                        deliveredCount: { $sum: 1 }
                    }
                }
            ];


            const result = await parcelsCollection.aggregate(pipeline).toArray();
            res.send(result)
        })


        app.patch('/riders/:id', verifyFBToken, verifyAdmin, async (req, res) => {
            const status = req.body.status;
            const id = req.params.id;
            const query = { _id: new ObjectId(id) }
            const updatedDoc = {
                $set: {
                    status: status,
                    workStatus: 'available'
                }
            }

            const result = await ridersCollection.updateOne(query, updatedDoc);

            if (status === 'approved') {
                const email = req.body.email;
                const userQuery = { email }
                const updateUser = {
                    $set: {
                        role: 'rider'
                    }
                }

                const userResult = await userCollection.updateOne(userQuery, updateUser);
            }

            res.send(result);
        })

        app.delete('/riders/:id', async (req, res) => {
            const id = req.params.id;
            const query = { _id: new ObjectId(id) };
            const result = await ridersCollection.deleteOne(query);
            res.send(result);
        })


        // fundings 

        app.post('/fundings', verifyFBToken, async (req, res) => {
            const funding = req.body;

            // basic validation
            if (!funding.amount || funding.amount <= 0) {
                return res.status(400).send({ message: 'Invalid donation amount' });
            }

            funding.status = 'pending'; // pending | approved | paid | rejected
            funding.createdAt = new Date();

            const result = await fundingsCollection.insertOne(funding);
            res.send(result);
        });

        app.get('/fundings', verifyFBToken, async (req, res) => {
            const email = req.query.email;

            if (email !== req.decoded_email) {
                return res.status(403).send({ message: 'forbidden access' });
            }

            const query = { donorEmail: email };
            const result = await fundingsCollection
                .find(query)
                .sort({ createdAt: -1 })
                .toArray();

            res.send(result);
        });

        app.get('/admin/fundings', verifyFBToken, verifyAdmin, async (req, res) => {
            const result = await fundingsCollection
                .find({})
                .sort({ createdAt: -1 })
                .toArray();

            res.send(result);
        });

        app.patch('/admin/fundings/:id', verifyFBToken, verifyAdmin, async (req, res) => {
            const id = req.params.id;
            const { status } = req.body; // approved | rejected | paid

            const query = { _id: new ObjectId(id) };
            const updateDoc = {
                $set: {
                    status: status,
                    updatedAt: new Date()
                }
            };

            const result = await fundingsCollection.updateOne(query, updateDoc);
            res.send(result);
        });

        app.delete('/fundings/:id', verifyFBToken, async (req, res) => {
            const id = req.params.id;

            const donation = await fundingsCollection.findOne({
                _id: new ObjectId(id)
            });

            if (!donation) {
                return res.status(404).send({ message: 'Donation not found' });
            }

            // user can delete only their own donation
            if (donation.donorEmail !== req.decoded_email) {
                return res.status(403).send({ message: 'forbidden access' });
            }

            // optional rule: only pending donations can be deleted
            if (donation.status !== 'pending') {
                return res.status(400).send({
                    message: 'Only pending donations can be deleted'
                });
            }

            const result = await fundingsCollection.deleteOne({
                _id: new ObjectId(id)
            });

            res.send(result);
        });

        app.post('/funding-checkout-session', verifyFBToken, async (req, res) => {
            const funding = req.body;
            const amount = parseInt(funding.amount * 100);

            const session = await stripe.checkout.sessions.create({
                line_items: [
                    {
                        price_data: {
                            currency: 'usd',
                            unit_amount: amount,
                            product_data: {
                                name: `Donation - ${funding.purpose}`
                            }
                        },
                        quantity: 1,
                    }
                ],
                customer_email: funding.donorEmail,
                metadata: {
                    fundingId: funding.fundingId
                },
                mode: 'payment',
                success_url: `${process.env.SITE_DOMAIN}/dashboard/funding-success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${process.env.SITE_DOMAIN}/dashboard/funding-cancelled`,
            });

            res.send({ url: session.url });
        });


        // donation request related api
        // Delete donation request (Admin only)
        app.delete('/donation-requests/:id', verifyFBToken, verifyAdmin, async (req, res) => {
            const id = req.params.id;

            const query = { _id: new ObjectId(id) };
            const result = await donationRequestsCollection.deleteOne(query);

            if (result.deletedCount === 1) {
                res.send({ deletedCount: 1 });
            } else {
                res.status(404).send({ message: 'Donation request not found' });
            }
        });

        // Get all donation requests (Admin)
        app.get('/donation-requests', verifyFBToken, verifyAdmin, async (req, res) => {
            const result = await donationRequestsCollection
                .find({})
                .sort({ createdAt: -1 })
                .toArray();

            res.send(result);
        });

        app.get(
            '/donation-requests/all',
            verifyFBToken,
            verifyVolunteerOrAdmin,
            async (req, res) => {
                const user = await userCollection.findOne({ email: req.decoded_email });

                const query = {};
                if (user.role === 'volunteer') {
                    query.status = 'approved';
                }

                const result = await donationRequestsCollection
                    .find(query)
                    .sort({ createdAt: -1 })
                    .toArray();

                res.send(result);
            }
        );

        app.post('/donation-requests', verifyFBToken, async (req, res) => {
            const donation = req.body;

            if (!donation.bloodGroup || !donation.requestRegion || !donation.requestDistrict) {
                return res.status(400).send({ message: 'Missing required fields' });
            }

            donation.requesterEmail = req.decoded_email;
            donation.status = 'pending';
            donation.createdAt = new Date();

            const result = await donationRequestsCollection.insertOne(donation);
            res.send(result);
        });

        // Get logged-in user's donation requests
        app.get('/my-donation-requests', verifyFBToken, async (req, res) => {
            const email = req.decoded_email;

            const result = await donationRequestsCollection
                .find({ requesterEmail: email })
                .sort({ createdAt: -1 })
                .toArray();

            res.send(result);
        });

        // Update donation request status (Admin)
        // app.patch('/donation-requests/:id/status', verifyFBToken, verifyAdmin, async (req, res) => {
        //     const id = req.params.id;
        //     const { status } = req.body; // approved | rejected | completed

        //     const validStatuses = ['approved', 'rejected', 'completed'];
        //     if (!validStatuses.includes(status)) {
        //         return res.status(400).send({ message: 'Invalid status' });
        //     }

        //     const result = await donationRequestsCollection.updateOne(
        //         { _id: new ObjectId(id) },
        //         {
        //             $set: {
        //                 status,
        //                 updatedAt: new Date()
        //             }
        //         }
        //     );

        //     res.send(result);
        // });


        app.patch(
            '/donation-requests/:id/status',
            verifyFBToken,
            verifyVolunteerOrAdmin,
            async (req, res) => {
                const { status } = req.body;
                const user = await userCollection.findOne({ email: req.decoded_email });

                const donation = await donationRequestsCollection.findOne({
                    _id: new ObjectId(req.params.id)
                });

                if (!donation) {
                    return res.status(404).send({ message: 'Request not found' });
                }
                if (user.role === 'volunteer') {
                    if (donation.status !== 'approved' || status !== 'completed') {
                        return res.status(403).send({
                            message: 'Volunteer can only complete approved requests'
                        });
                    }
                }

                await donationRequestsCollection.updateOne(
                    { _id: donation._id },
                    { $set: { status, updatedAt: new Date() } }
                );

                res.send({ success: true });
            }
        );


        app.get('/donation-requests/volunteer', verifyFBToken, async (req, res) => {
            const email = req.decoded_email;

            const user = await userCollection.findOne({ email });
            if (user.role !== 'volunteer') {
                return res.status(403).send({ message: 'Forbidden' });
            }

            const result = await donationRequestsCollection.find({
                volunteerEmail: email,
                status: 'volunteer_assigned'
            }).toArray();

            res.send(result);
        });


        app.patch('/funding-payment-success', verifyFBToken, async (req, res) => {
            const sessionId = req.query.session_id;

            const session = await stripe.checkout.sessions.retrieve(sessionId);

            if (session.payment_status !== 'paid') {
                return res.send({ success: false });
            }

            const transectionId = session.payment_intent;

            // avoid duplicate payment
            const exists = await paymentCollection.findOne({ transectionId });
            if (exists) {
                return res.send({ success: true, transectionId });
            }

            const fundingId = session.metadata.fundingId;

            // update funding status
            await fundingsCollection.updateOne(
                { _id: new ObjectId(fundingId) },
                {
                    $set: {
                        status: 'paid',
                        paidAt: new Date()
                    }
                }
            );
            const paymentDoc = {
                amount: session.amount_total / 100,
                currency: session.currency,
                customerEmail: session.customer_email,
                transectionId,
                paymentStatus: session.payment_status,
                paidAt: new Date(),
                type: 'funding',
                fundingId
            };

            await paymentCollection.insertOne(paymentDoc);

            res.send({
                success: true,
                transectionId,
                message: 'Funding payment successful'
            });

        });

        app.post('/volunteer-apply', verifyFBToken, async (req, res) => {
            const email = req.decoded_email;

            const exists = await volunteersCollection.findOne({ email });
            if (exists) {
                return res.status(400).send({ message: 'Already applied' });
            }

            const volunteer = {
                ...req.body,
                email,
                status: 'pending',
                createdAt: new Date()
            };

            const result = await volunteersCollection.insertOne(volunteer);
            res.send(result);
        });



        app.get('/admin/volunteers', verifyFBToken, verifyAdmin, async (req, res) => {
            const result = await volunteersCollection
                .find({})
                .sort({ createdAt: -1 })
                .toArray();

            res.send(result);
        });


        app.patch('/admin/volunteers/:id', verifyFBToken, verifyAdmin, async (req, res) => {
            const { status } = req.body;
            const id = req.params.id;

            const volunteer = await volunteersCollection.findOne({ _id: new ObjectId(id) });
            if (!volunteer) {
                return res.status(404).send({ message: 'Volunteer not found' });
            }

            await volunteersCollection.updateOne(
                { _id: new ObjectId(id) },
                {
                    $set: {
                        status,
                        updatedAt: new Date()
                    }
                }
            );

            // Promote user to volunteer
            if (status === 'approved') {
                await userCollection.updateOne(
                    { email: volunteer.email },
                    { $set: { role: 'volunteer' } }
                );
            }

            res.send({ success: true });
        });

        app.get('/users/profile', verifyFBToken, async (req, res) => {
            const email = req.decoded_email;

            const user = await userCollection.findOne({ email });

            if (!user) {
                return res.status(404).send({ message: 'User not found' });
            }

            res.send(user);
        });


        app.get('/volunteer/requests', verifyFBToken, async (req, res) => {
            const email = req.decoded_email;

            const user = await userCollection.findOne({ email });
            if (user.role !== 'volunteer') {
                return res.status(403).send({ message: 'Forbidden' });
            }

            const result = await donationRequestsCollection
                .find({ status: 'approved' }) // only approved donation requests
                .sort({ createdAt: -1 })
                .toArray();

            res.send(result);
        });

        app.get('/admin/dashboard-stats', verifyFBToken, verifyAdmin, async (req, res) => {

            const donationPipeline = [
                {
                    $group: {
                        _id: '$status',
                        count: { $sum: 1 }
                    }
                },
                {
                    $project: {
                        status: '$_id',
                        count: 1,
                        _id: 0
                    }
                }
            ];

            const donationStats = await donationRequestsCollection
                .aggregate(donationPipeline)
                .toArray();

            res.send(donationStats);
        });

















        // Search Donors API

        // Search Donors API - FIXED VERSION
        // Diagnostic endpoint to check donors in database
        app.get('/donors/debug', async (req, res) => {
            try {
                const allDonors = await userCollection.find({ role: 'donor' }).limit(5).toArray();
                const totalDonors = await userCollection.countDocuments({ role: 'donor' });
                
                res.json({
                    totalDonors,
                    sampleDonors: allDonors,
                    sampleFields: allDonors[0] ? Object.keys(allDonors[0]) : []
                });
            } catch (error) {
                res.status(500).json({ error: error.message });
            }
        });

        app.get('/search-donors', async (req, res) => {
            try {
                const { bloodGroup, region, district } = req.query;

                // Build filter object
                const filter = { role: 'donor' };

                if (bloodGroup && bloodGroup.trim() !== '') {
                    filter.bloodGroup = bloodGroup;
                }

                // Handle both 'region' and 'upazila' field names (database uses 'upazila', frontend sends 'region')
                if (region && region.trim() !== '') {
                    filter.$or = [
                        { region: region },
                        { upazila: region }
                    ];
                }

                if (district && district.trim() !== '') {
                    filter.district = district;
                }

                console.log('Search filter:', JSON.stringify(filter, null, 2));

                const donors = await userCollection.find(filter).toArray();

                console.log(`Found ${donors.length} donors matching criteria`);

                res.status(200).json(donors);
            } catch (error) {
                console.error('Error searching donors:', error);
                res.status(500).json({ message: 'Error searching donors', error: error.message });
            }
        });

        // tracking related api


        app.get('/trackings/:trackingId/logs', async (req, res) => {
            const trackingId = req.params.trackingId;
            const query = { trackingId };
            const result = await trackingsCollection.find(query).toArray();
            res.send(result)

        })



        // Send a ping to confirm a successful connection
        // await client.db("admin").command({ ping: 1 });
        // console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);







app.get('/', (req, res) => {
    res.send('Zap is shipting shipting!')
})

app.listen(port, () => {
    console.log(`Example app listening on port ${port}`)
})
